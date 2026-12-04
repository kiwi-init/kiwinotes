import AppKit
import KiwiHelperCore
import SwiftUI

/// The meeting panel (R2, #195): "Gravar esta reunião?", "A reunião acabou?" and, while it records, the meeting
/// pill with the time, "pausar meu mic" and ✓ to stop. A non-activating panel at the bottom of the screen, like the
/// dictation pill (ADR 0005): it never takes the focus or the keyboard from the meeting. It steps aside while the
/// dictation pill is on screen (dictating with Fn during a meeting goes on working). Call it on the main thread.
///
/// Spec #70 (T996): it drags (by the band's grip or the bar, not the buttons), minimizes to a small icon in every
/// state, and remembers where it was and whether it was minimized for the next meeting (D3, `MeetingPlacement`),
/// never outside the visible area.
final class MeetingPanel {
    var onAnswer: ((MeetingDetector.Answer) -> Void)?
    /// ✓ on the pill: stop recording.
    var onStop: (() -> Void)?
    /// The mic button on the pill: pause or resume the "you" channel.
    var onTogglePause: (() -> Void)?

    /// False in `--headless`: nothing reaches the screen.
    var enabled = true
    /// The probe's film (`--glass-probe --film`, T3021): the panel's own logic (what it shows, ✓, minimize, the clock),
    /// without its window. The film shows the view in a window of its own, outside every screen.
    var windowless = false
    /// The view's state, for the film's window.
    var viewState: MeetingViewState { state }

    private let state = MeetingViewState()
    private var panel: NSPanel?
    private var shown: MeetingDetector.Panel = .hidden
    /// The dictation pill is on screen: the meeting panel waits.
    private var dictating = false
    /// A ilha está ligada (spec #1957, T2439): a gravação fica nela, e o painel só mostra as perguntas.
    var recordingInIsland = false {
        didSet { if oldValue != recordingInIsland { update() } }
    }
    private var clock: Timer?
    private var orderOutWork: DispatchWorkItem?
    private var mouseTimer: Timer?
    /// A drag in progress: the window and the mouse where it started.
    private var drag: (frame: CGRect, mouse: CGPoint)?

    /// Where the panel was left and whether it was minimized (D3), kept between meetings.
    static let spotKey = "meeting.spot"
    var loadSpot: () -> Data? = { UserDefaults.standard.data(forKey: MeetingPanel.spotKey) }
    var saveSpot: (Data) -> Void = { UserDefaults.standard.set($0, forKey: MeetingPanel.spotKey) }

    /// The cat's palette (its id): the minimized icon shows a question in its Kiwi color (D4).
    var palette: String? {
        didSet { state.kiwiColor = KiwiPalette.accent(palette) }
    }

    init() {
        state.onAnswer = { [weak self] in self?.onAnswer?($0) }
        state.onStop = { [weak self] in
            // On the glass, the pill closes into a green ✓ before it goes (T3021).
            self?.state.done = true
            self?.onStop?()
        }
        state.onTogglePause = { [weak self] in self?.onTogglePause?() }
        state.onDrag = { [weak self] ended in self?.dragged(ended: ended) }
        state.onMinimize = { [weak self] in self?.setMinimized(true) }
        state.onExpand = { [weak self] in self?.setMinimized(false) }
        state.onPiece = { [weak self] in self?.keepOnScreen() }
    }

    /// The panel is on screen (the learn card goes above it).
    var isShowing: Bool { state.visible }

    /// What the detector says to show. `now` is the detector's clock (`systemUptime`).
    func show(_ panel: MeetingDetector.Panel) {
        guard enabled else { return }
        shown = panel
        update()
    }

    /// The dictation pill appeared or left.
    func setDictating(_ on: Bool) {
        guard on != dictating else { return }
        dictating = on
        update()
    }

    private func update() {
        var visible = shown != .hidden && !dictating
        if recordingInIsland, case .recording = shown { visible = false }
        if shown != .hidden { state.panel = shown }
        tickClock()
        // O relógio da pílula só com ela à vista (com a ilha, o tempo anda na ilha).
        if case .recording = shown, visible {
            if clock == nil {
                let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tickClock() }
                RunLoop.main.add(timer, forMode: .common)
                clock = timer
            }
        } else {
            clock?.invalidate()
            clock = nil
        }
        if visible { present() } else { dismiss() }
    }

    private func tickClock() {
        guard case let .recording(_, since, _) = shown else { return }
        state.elapsed = MeetingText.elapsed(ProcessInfo.processInfo.systemUptime - since)
    }

    // MARK: Panel

    private func present() {
        orderOutWork?.cancel()
        // A drag left from before (its gesture never ended) doesn't carry into this panel.
        drag = nil
        // Placed when it shows up: where it was left (D3), or today's place; while it's on screen it stays put (no
        // jumping to the mouse's screen mid-meeting).
        if !state.visible {
            let spot = MeetingPlacement.decode(loadSpot())
            if !windowless, let screen = Self.targetScreen() {
                let panel = self.panel ?? makePanel()
                self.panel = panel
                let frame = MeetingPlacement.frame(
                    spot: spot, screens: NSScreen.screens.map(Self.info), current: Self.info(screen),
                    size: MeetingWindow.size, insets: MeetingWindow.insets(state, minimized: spot?.minimized ?? false),
                    standard: MeetingWindow.standard
                )
                panel.setFrame(frame, display: false)
            }
            state.chrome = MeetingChrome(minimized: spot?.minimized ?? false)
        }
        // Whatever shows now is new: the green ✓ of a ✓ before it (a stop that failed, the pill that stayed) doesn't
        // carry into it (T3021, rodada 1).
        state.done = false
        state.visible = true
        guard !windowless else { return }
        let panel = self.panel ?? makePanel()
        self.panel = panel
        panel.orderFrontRegardless()
        trackMouse(true)
    }

    private func dismiss() {
        guard state.visible else { return }
        state.visible = false
        // Gone mid-drag (the Fn of the dictation, the question expiring, the recording's end): the drag ends here, and
        // where it got to is remembered.
        endDrag()
        trackMouse(false)
        guard !windowless else { return }
        let work = DispatchWorkItem { [weak self] in self?.panel?.orderOut(nil) }
        orderOutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + LiquidPlan.orderOutDelay(glass: KiwiGlass.on && !state.noGlass, done: state.done), execute: work)
    }

    // MARK: Clicks

    /// The panel (480×92) is much bigger than the recording pill: taking clicks on all of it blocked the app, the Dock
    /// and the desktop around the pill for the whole meeting (spec #12845). Like the dictation pill, it only takes them
    /// while the mouse is over the card or the pill itself (`OverlayLayout.takesClick`).
    private func trackMouse(_ on: Bool) {
        guard on else {
            mouseTimer?.invalidate()
            mouseTimer = nil
            panel?.ignoresMouseEvents = true
            return
        }
        guard mouseTimer == nil else { return }
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.updateMouse() }
        RunLoop.main.add(timer, forMode: .common) // keeps running while a button is being pressed
        mouseTimer = timer
        updateMouse()
    }

    private func updateMouse() {
        guard let panel else { return }
        // A drag whose gesture never ended (the view left the tree, the panel went away mid-drag): the button is up, so
        // it's over. Otherwise the whole window would keep taking every click (rodada 1 do T996).
        if drag != nil, NSEvent.pressedMouseButtons & 1 == 0 { endDrag() }
        // Only what's on screen takes the click (`MeetingChrome.clickBox`), measured in the view (480 wide), which sits
        // `side` points into the wider window.
        let piece = state.contentFrame.map { MeetingChrome.clickBox(content: $0, chrome: state.chrome).offsetBy(dx: MeetingWindow.side, dy: 0) }
        let take = drag != nil || OverlayLayout.takesClick(panel: panel.frame, pill: piece, mouse: NSEvent.mouseLocation)
        if panel.ignoresMouseEvents == take { panel.ignoresMouseEvents = !take }
        // The hover opens the band (or the expand on the icon). From here and not from SwiftUI: outside the piece the
        // panel ignores the mouse, and the view would never hear it leave.
        if state.chrome.hover != take { state.chrome.hover = take }
    }

    // MARK: Drag, minimize and the remembered spot (spec #70)

    /// The bar or the grip being dragged: the window follows the mouse, inside the visible area of the screen under
    /// it. At the end, the spot is saved for the next meeting.
    private func dragged(ended: Bool) {
        guard let panel else { return }
        let mouse = NSEvent.mouseLocation
        if drag == nil { drag = (panel.frame, mouse) }
        guard let start = drag else { return }
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? panel.screen ?? NSScreen.main
        if let screen {
            let frame = MeetingPlacement.dragged(from: start.frame, mouseStart: start.mouse, mouse: mouse, visible: screen.visibleFrame, insets: MeetingWindow.insets(state))
            panel.setFrame(frame, display: true)
        }
        if ended { endDrag() }
    }

    private func endDrag() {
        guard drag != nil else { return }
        drag = nil
        remember()
    }

    private func setMinimized(_ on: Bool) {
        if on { state.chrome.minimize() } else { state.chrome.expand() }
        keepOnScreen()
        remember()
    }

    /// The piece changed size (another state, minimized, expanded): it stays inside the visible area. Expanding an icon
    /// left on the screen's right edge brings the bar in.
    private func keepOnScreen() {
        guard let panel, state.visible, drag == nil, let screen = panel.screen else { return }
        let frame = MeetingPlacement.clamp(panel.frame, visible: screen.visibleFrame, insets: MeetingWindow.insets(state))
        if frame != panel.frame { panel.setFrame(frame, display: true) }
    }

    private func remember() {
        guard let panel, let screen = panel.screen ?? Self.targetScreen() else { return }
        let spot = MeetingPlacement.spot(of: panel.frame, on: Self.info(screen), minimized: state.chrome.minimized)
        if let data = MeetingPlacement.encode(spot) { saveSpot(data) }
    }

    private static func info(_ screen: NSScreen) -> MeetingScreen {
        let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
        return MeetingScreen(id: number?.stringValue ?? screen.localizedName, frame: screen.frame, visible: screen.visibleFrame)
    }

    private static func targetScreen() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }

    private func makePanel() -> NSPanel {
        let panel = MeetingNSPanel(
            contentRect: CGRect(origin: .zero, size: MeetingWindow.size),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: true
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true // until the mouse is over the card or the pill (trackMouse)
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        let host = MeetingHostingView(rootView: MeetingWindowView(state: state))
        host.frame = CGRect(origin: .zero, size: MeetingWindow.size)
        panel.contentView = host
        return panel
    }
}

private final class MeetingNSPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// Never key, so the first click has to count.
private final class MeetingHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// The window around the view (spec #70): `side` points of transparent room on each side, so the band (on hover) and
/// the minimized icon can sit left of the content without moving it. The view itself keeps its size and place.
enum MeetingWindow {
    static let side = MeetingChrome.bandWidth
    static let size = CGSize(width: MeetingView.panelSize.width + 2 * side, height: MeetingView.panelSize.height)
    /// Today's card, before anything is measured: 429×56, centered above the shadow's room.
    static let card = CGRect(x: 25.5, y: 22, width: 429, height: 56)

    /// What may hang off the visible area: all but the box (the content with the band's room, or the icon), from the
    /// last measure, or today's card before one.
    static func insets(_ state: MeetingViewState, minimized: Bool? = nil) -> MeetingPlacement.Insets {
        let box = MeetingChrome.box(content: state.contentFrame ?? card, minimized: minimized ?? state.chrome.minimized)
        return MeetingChrome.insets(box: box, window: size, side: side)
    }

    /// Today's place (bottom center, above the Dock), for the window: the view lands where it always did.
    static func standard(_ screen: MeetingScreen) -> CGRect {
        OverlayLayout.frame(screen: screen.frame, visible: screen.visible, size: MeetingView.panelSize, pillBottom: MeetingView.bottom)
            .insetBy(dx: -side, dy: 0)
    }
}

/// The view inside the wider window.
struct MeetingWindowView: View {
    @ObservedObject var state: MeetingViewState

    var body: some View {
        MeetingView(state: state)
            .padding(.horizontal, MeetingWindow.side)
            .frame(width: MeetingWindow.size.width, height: MeetingWindow.size.height)
    }
}

// MARK: - SwiftUI

final class MeetingViewState: ObservableObject {
    @Published var visible = false
    @Published var panel: MeetingDetector.Panel = .hidden
    @Published var elapsed = "0:00"
    /// The band on hover and the minimized icon (spec #70).
    @Published var chrome = MeetingChrome()
    /// The Kiwi color of the cat's palette: the minimized icon on a question (D4).
    @Published var kiwiColor: UInt32 = KiwiPalette.accent(nil)
    /// ✓ was clicked: on the glass, the pill closes into a green ✓ as it goes (T3021).
    @Published var done = false
    /// Where the card or the pill is inside the view (top-left based, without the band), last measured: for
    /// `MeetingPanel.updateMouse` and the clamp. Not published: nothing on screen depends on it.
    var contentFrame: CGRect? {
        didSet { if contentFrame != oldValue { onPiece() } }
    }
    /// The part that may draw, for the clamp: the content with the band's room, or the icon with the expand's
    /// (`MeetingChrome.box`). The click is narrower: `MeetingChrome.clickBox`.
    var boxFrame: CGRect? { contentFrame.map { MeetingChrome.box(content: $0, minimized: chrome.minimized) } }
    /// Snapshots: the dot doesn't breathe, so the PNG shows it at full color.
    var still = false
    /// Snapshots: today's look even on macOS 26. The `ImageRenderer` doesn't draw the glass, and the PNG came out empty.
    var noGlass = false
    /// Snapshots: tint the part that takes the click and outline the whole panel (spec #12845).
    var showClicks = false
    var onAnswer: (MeetingDetector.Answer) -> Void = { _ in }
    var onStop: () -> Void = {}
    var onTogglePause: () -> Void = {}
    /// The bar or the grip dragged (true at the end), and the band's minimize and the icon's expand.
    var onDrag: (Bool) -> Void = { _ in }
    var onMinimize: () -> Void = {}
    var onExpand: () -> Void = {}
    /// The piece changed size: the panel keeps it on the screen.
    var onPiece: () -> Void = {}
}

/// The app's colors (`app/ui/src/styles/tokens.css`), light and dark: the meeting panel follows the system theme.
enum MeetingStyle {
    static func surface(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0x18181A) : .white }
    static func text(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0xECECEF) : Color(hex: 0x18181B) }
    static func text2(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0xA3A3AB) : Color(hex: 0x56565E) }
    static func border(_ s: ColorScheme) -> Color { s == .dark ? .white.opacity(0.15) : .black.opacity(0.13) }
    static func accent(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0x8AB4FF) : Color(hex: 0x1A56DB) }
    static func onAccent(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0x0B1A33) : .white }
    static func danger(_ s: ColorScheme) -> Color { s == .dark ? Color(hex: 0xFF6259) : Color(hex: 0xD1342A) }
    static func quiet(_ s: ColorScheme) -> Color { s == .dark ? .white.opacity(0.1) : .black.opacity(0.06) }
    /// The green of "done": the ✓ the pill closes into (the approved proposal, T2030).
    static let done = Color(hex: 0x73B854)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

struct MeetingView: View {
    static let panelSize = CGSize(width: 480, height: 92)
    /// Transparent room under the card for its shadow.
    static let bottom: CGFloat = 14

    @ObservedObject var state: MeetingViewState
    /// The liquid glass (spec #33, T533): one glass piece that changes shape between the states. Off before macOS 26,
    /// with "Reduce transparency" on or with `KIWI_GLASS=off` (`GlassRule`): exactly today's look. It follows the
    /// system setting live.
    @ObservedObject private var kiwiGlass = KiwiGlass.shared
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The glass piece now (T3021): its outline, moved by the springs (`reshape`).
    @State private var shell = LiquidShape.zero
    /// The glass piece is out (it appeared and didn't start to leave).
    @State private var shellOut = false
    /// On the glass, the state whose content is drawn: it follows `state.panel`, and a new content gives way to the
    /// next one in a crossfade (T3021, rodada 1).
    @State private var drawn: MeetingDetector.Panel = .hidden

    var body: some View {
        VStack {
            Spacer(minLength: 0)
            if liquid {
                piece
                    .opacity(state.visible ? 1 : 0)
                    .animation(OverlayStyle.fade, value: state.visible)
            } else {
                piece
                    .opacity(state.visible ? 1 : 0)
                    .scaleEffect(state.visible || reduceMotion ? 1 : 0.9, anchor: .bottom)
                    .offset(y: state.visible || reduceMotion ? 0 : 6)
                    .animation(state.visible ? (reduceMotion ? OverlayStyle.fade : OverlayStyle.pop) : OverlayStyle.fade, value: state.visible)
            }
        }
        .padding(.bottom, Self.bottom)
        .animation(reduceMotion ? nil : OverlayStyle.fade, value: state.chrome)
        .frame(width: Self.panelSize.width, height: Self.panelSize.height)
        .mask(alignment: .topLeading) {
            if liquid { LiquidOutline(shape: shell) } else { Rectangle() }
        }
        .background(alignment: .topLeading) {
            if liquid, #available(macOS 26, *) {
                LiquidGlass(shape: shell, fill: state.done && !state.visible ? MeetingStyle.done : nil) {
                    if state.done && !state.visible {
                        Image(systemName: "checkmark").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                    }
                }
                .modifier(LiquidTraced(name: "reuniao", rect: shell.rect))
                .opacity(shellOut ? 1 : 0)
                .animation(shellOut ? nil : .easeOut(duration: 0.2).delay(state.done ? 0.55 : 0.2), value: shellOut)
            }
        }
        .overlay(state.showClicks ? Rectangle().strokeBorder(Color.red, style: StrokeStyle(lineWidth: 2, dash: [6, 4])) : nil)
        .coordinateSpace(name: "meeting")
        .onPreferenceChange(MeetingPillFrameKey.self) {
            state.contentFrame = $0
            reshape()
        }
        .onChange(of: state.chrome) { _, _ in reshape() }
        .onChange(of: state.visible) { _, _ in reshape() }
        .onChange(of: liquid) { _, _ in shellOut = false; shell = .zero; reshape() }
        .onAppear { drawn = state.panel }
        .onChange(of: state.panel) { _, panel in
            if Self.kind(panel) == Self.kind(drawn) {
                drawn = panel
            } else {
                withAnimation(LiquidMotion.crossfade(reduceMotion: reduceMotion)) { drawn = panel }
            }
        }
    }

    /// The glass on and drawn by this view: one piece whose outline the springs move (T3021).
    private var liquid: Bool {
        if #available(macOS 26, *) { return glass }
        return false
    }

    /// Moves the glass to where it goes now, with the approved springs: it comes out of a drop, grows with `surgir`,
    /// closes with `fechar`, and leaves into a drop (or, after ✓, into a green ✓). "Reduce motion": a short ease.
    private func reshape() {
        guard liquid else { return }
        if state.visible {
            guard let content = state.contentFrame else { return }
            let target = LiquidPlan.meeting(content: content, chrome: state.chrome, pill: isPill, cardRadius: Self.glassRadius)
            if !shellOut {
                shellOut = true
                var still = Transaction()
                still.disablesAnimations = true
                let drop = LiquidShape.drop(at: target.rect, side: LiquidPlan.dropSide)
                LiquidTrace.aim?("reuniao", drop.rect, false)
                withTransaction(still) { shell = drop }
                DispatchQueue.main.async {
                    LiquidTrace.aim?("reuniao", target.rect, true)
                    withAnimation(LiquidMotion.anim(.surgir, reduceMotion: reduceMotion)) { shell = target }
                }
            } else if target != shell {
                let step = LiquidStep.reshape(from: shell.rect.size, to: target.rect.size, band: state.chrome.showsBand, reduceMotion: reduceMotion)
                LiquidTrace.aim?("reuniao", target.rect, true)
                withAnimation(LiquidMotion.anim(step, reduceMotion: reduceMotion)) { shell = target }
            }
        } else if shellOut {
            shellOut = false
            let leaving = LiquidPlan.leaving(from: shell, done: state.done)
            LiquidTrace.aim?("reuniao", leaving.rect, true)
            withAnimation(LiquidMotion.anim(.fechar, reduceMotion: reduceMotion)) { shell = leaving }
        }
    }

    /// The piece: the card or the pill in one shell, with the band (grip and minimize) on its left on hover; or,
    /// minimized, the small icon where the band starts (spec #70). The content is measured either way
    /// (`MeetingPanel.updateMouse` and the clamp), and with no hover nor minimize it draws exactly like before.
    @ViewBuilder
    private var piece: some View {
        if case .hidden = state.panel {
            EmptyView()
        } else if state.chrome.minimized {
            measured
                .hidden()
                .overlay(alignment: .leading) {
                    icon.offset(x: -MeetingChrome.bandWidth)
                }
        } else {
            surfaced(
                HStack(spacing: 0) {
                    if state.chrome.showsBand {
                        band.transition(.opacity)
                    }
                    measured
                }
            )
            .overlay(state.showClicks ? Color.green.opacity(0.45) : Color.clear)
            .contentShape(Rectangle())
            .gesture(drag)
            // The band grows to the left and the content stays put.
            .offset(x: state.chrome.showsBand ? -MeetingChrome.bandWidth / 2 : 0)
        }
    }

    private var measured: some View {
        shownContent.background(GeometryReader { g in
            Color.clear.preference(key: MeetingPillFrameKey.self, value: g.frame(in: .named("meeting")))
        })
    }

    /// On the glass, a new state's content (the invitation that becomes the pill) gives way to the next one while the
    /// outline moves, instead of in one frame (T3021, rodada 1). The place and the measure come from the new content
    /// alone, hidden; on top, the old one fades out and the new one in. Off the glass, today's: the content itself.
    @ViewBuilder
    private var shownContent: some View {
        if liquid {
            content
                .hidden()
                .overlay(alignment: .bottom) {
                    ZStack(alignment: .bottom) {
                        content(drawn)
                            .id(Self.kind(drawn))
                            .transition(.opacity)
                    }
                }
        } else {
            content
        }
    }

    /// Which content shows: a new one fades in (the clock and the paused mic change inside the same one).
    private static func kind(_ panel: MeetingDetector.Panel) -> String {
        switch panel {
        case .hidden: return "hidden"
        case .suggest: return "suggest"
        case .askEnded: return "askEnded"
        case .recording: return "recording"
        }
    }

    /// The window follows the mouse (`MeetingPanel.dragged`); the buttons keep their clicks, their gestures come first.
    private var drag: some Gesture {
        DragGesture(minimumDistance: 2, coordinateSpace: .global)
            .onChanged { _ in state.onDrag(false) }
            .onEnded { _ in state.onDrag(true) }
    }

    private var isPill: Bool {
        if case .recording = state.panel { return true }
        return false
    }

    /// Today's surface around the piece: the card's rounded rectangle or the pill's capsule.
    @ViewBuilder
    private func surfaced(_ view: some View) -> some View {
        if liquid {
            // On the glass the one piece behind it is the surface, and the view keeps its identity from the invitation to
            // the pill: a branch here would rebuild it, and its content would swap in one frame (T3021, rodada 1).
            view
        } else if isPill {
            view.meetingSurface(glass: glass, Capsule(style: .continuous), shadow: 10, scheme: scheme)
        } else {
            view.meetingSurface(glass: glass, RoundedRectangle(cornerRadius: glass ? Self.glassRadius : 14, style: .continuous), shadow: 12, scheme: scheme)
        }
    }

    /// The band the hover opens: the grip (⋮⋮), minimize (−) and a thin rule before the content (the approved
    /// proposal, #230).
    private var band: some View {
        HStack(spacing: 4) {
            MeetingGrip(color: text2, hot: text, fill: quiet)
                .accessibilityLabel(MeetingText.move)
            CircleButton(symbol: "minus", fill: quiet, mark: text, label: MeetingText.minimize, size: 24, liquid: glass, action: state.onMinimize)
            Rectangle()
                .fill(glass ? Color.primary.opacity(0.15) : MeetingStyle.border(scheme))
                .frame(width: 0.5, height: isPill ? 22 : 30)
                .padding(.leading, 5)
        }
        .padding(.leading, 6)
        .frame(width: MeetingChrome.bandWidth, alignment: .leading)
    }

    /// Minimized (D4): the red dot breathing while recording; a question waiting, the dot in the Kiwi's color with a
    /// soft ring. On hover, expand (⤢) at its side.
    private var icon: some View {
        HStack(spacing: 0) {
            Group {
                if isPill {
                    RecordDot(color: MeetingStyle.danger(scheme), pulse: !reduceMotion && !state.still)
                } else {
                    Circle()
                        .fill(Color(hex: state.kiwiColor))
                        .frame(width: 10, height: 10)
                        .background(Circle().fill(Color(hex: state.kiwiColor).opacity(0.22)).frame(width: 18, height: 18))
                }
            }
            .frame(width: MeetingChrome.icon, height: MeetingChrome.icon)
            if state.chrome.showsExpand {
                CircleButton(
                    symbol: "arrow.up.left.and.arrow.down.right", fill: quiet, mark: text,
                    label: MeetingText.expand, size: 26, liquid: glass, action: state.onExpand
                )
                .padding(.trailing, MeetingChrome.iconExpand - 26)
                .transition(.opacity)
            }
        }
        .frame(height: MeetingChrome.icon)
        .meetingSurface(glass: glass, Capsule(style: .continuous), shadow: 10, scheme: scheme)
        .overlay(state.showClicks ? Color.green.opacity(0.45) : Color.clear)
        .contentShape(Capsule())
        .gesture(drag)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(isPill ? MeetingText.recording(state.elapsed) : title)
    }

    private var title: String {
        if case .askEnded = state.panel { return MeetingText.askEndedTitle }
        return MeetingText.suggestTitle
    }

    private var glass: Bool { kiwiGlass.on && !state.noGlass }
    private var text: Color { glass ? .primary : MeetingStyle.text(scheme) }
    private var text2: Color { glass ? .secondary : MeetingStyle.text2(scheme) }
    private var quiet: Color { glass ? Color.primary.opacity(0.1) : MeetingStyle.quiet(scheme) }

    /// The state's content. On the glass it swaps at once, and the moving outline cuts it (`LiquidOutline`), so the
    /// new one shows as the glass reaches it.
    private var content: some View { content(state.panel) }

    @ViewBuilder
    private func content(_ panel: MeetingDetector.Panel) -> some View {
        switch panel {
        case .hidden:
            EmptyView()
        case let .suggest(app):
            question(
                title: MeetingText.suggestTitle, detail: MeetingText.from(app),
                secondary: (MeetingText.notNow, .notNow), primary: (MeetingText.record, .record)
            )
        case let .askEnded(app):
            question(
                title: MeetingText.askEndedTitle, detail: MeetingText.released(app, minutes: 2),
                secondary: (MeetingText.keepGoing, .keepGoing), primary: (MeetingText.stop, .stop)
            )
        case let .recording(_, _, minePaused):
            recordingPill(minePaused: minePaused)
        }
    }


    /// The card's corner on the glass: a little rounder, like the macOS 26 panels (the approved proposal, #512).
    static let glassRadius: CGFloat = 18

    private func question(
        title: String, detail: String,
        secondary: (String, MeetingDetector.Answer), primary: (String, MeetingDetector.Answer)
    ) -> some View {
        HStack(spacing: 12) {
            RecordDot(color: MeetingStyle.danger(scheme), pulse: false)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(text)
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(text2)
                    .lineLimit(1)
            }
            .fixedSize()
            Spacer(minLength: 20)
            MeetingButton(label: secondary.0, fill: quiet, text: text, liquid: glass) {
                state.onAnswer(secondary.1)
            }
            MeetingButton(label: primary.0, fill: MeetingStyle.accent(scheme), text: MeetingStyle.onAccent(scheme), liquid: glass) {
                state.onAnswer(primary.1)
            }
        }
        .padding(.leading, glass ? 16 : 14)
        .padding(.trailing, 10)
        .frame(height: 56)
        .fixedSize()
    }

    private func recordingPill(minePaused: Bool) -> some View {
        HStack(spacing: 10) {
            RecordDot(color: MeetingStyle.danger(scheme), pulse: !reduceMotion && !state.still)
                .padding(.leading, 6)
            Text(state.elapsed)
                .font(.system(size: 13, weight: .semibold).monospacedDigit())
                .foregroundStyle(text)
                .frame(minWidth: 40, alignment: .leading)
            CircleButton(
                symbol: minePaused ? "mic.slash.fill" : "mic.fill",
                // On the glass, the paused mic is red inside the pill (the approved proposal, T2030).
                fill: minePaused ? MeetingStyle.danger(scheme).opacity(glass ? 0.28 : 0.16) : quiet,
                mark: minePaused ? MeetingStyle.danger(scheme) : text,
                label: minePaused ? MeetingText.resumeMine : MeetingText.pauseMine,
                liquid: glass,
                action: state.onTogglePause
            )
            CircleButton(
                symbol: "checkmark", fill: MeetingStyle.accent(scheme), mark: MeetingStyle.onAccent(scheme),
                label: MeetingText.stopRecording, liquid: glass, action: state.onStop
            )
        }
        .padding(.horizontal, 6)
        .frame(height: OverlayStyle.height)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MeetingText.recording(state.elapsed))
    }
}

extension View {
    /// The meeting card's or pill's surface: the glass in that shape, or today's solid fill with its border and shadow.
    @ViewBuilder
    func meetingSurface(glass: Bool, _ shape: some InsettableShape, shadow: CGFloat, scheme: ColorScheme) -> some View {
        if #available(macOS 26, *), glass {
            // The glass is the one piece behind the content (`LiquidGlass`, T3021), not a surface of each state.
            self
        } else {
            background(
                shape
                    .fill(MeetingStyle.surface(scheme))
                    .overlay(shape.strokeBorder(MeetingStyle.border(scheme), lineWidth: 0.5))
                    .shadow(color: .black.opacity(scheme == .dark ? 0.45 : 0.16), radius: shadow, y: 4)
            )
        }
    }
}

/// The red dot of a recording; it breathes while recording.
struct RecordDot: View {
    let color: Color
    let pulse: Bool
    @State private var on = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: 10, height: 10)
            .opacity(pulse && on ? 0.45 : 1)
            .animation(pulse ? .easeInOut(duration: 0.9).repeatForever() : nil, value: on)
            .onAppear { on = pulse }
    }
}

struct MeetingButton: View {
    let label: String
    let fill: Color
    let text: Color
    /// On the glass: the touch of the proposal (`LiquidPress`, T3021).
    var liquid = false
    let action: () -> Void

    var body: some View {
        let button = Button(action: action) {
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(text)
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 12)
                .frame(height: 28)
                .background(Capsule(style: .continuous).fill(fill))
                .contentShape(Capsule())
        }
        if liquid {
            button.buttonStyle(LiquidPress(on: true))
        } else {
            button.buttonStyle(.plain)
        }
    }
}

/// The band's grip: two columns of three dots, lit with the mouse on it. Dragging it moves the panel (the bar's gesture).
struct MeetingGrip: View {
    let color: Color
    let hot: Color
    let fill: Color
    @State private var over = false

    var body: some View {
        VStack(spacing: 3) {
            ForEach(0..<3, id: \.self) { _ in
                HStack(spacing: 3) {
                    Circle().frame(width: 3, height: 3)
                    Circle().frame(width: 3, height: 3)
                }
            }
        }
        .foregroundStyle(over ? hot : color)
        .frame(width: 22, height: OverlayStyle.button)
        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(over ? fill : .clear))
        .contentShape(Rectangle())
        .onHover { over = $0 }
    }
}

struct CircleButton: View {
    let symbol: String
    let fill: Color
    let mark: Color
    let label: String
    var size: CGFloat = OverlayStyle.button
    /// On the glass: the touch of the proposal (`LiquidPress`, T3021).
    var liquid = false
    let action: () -> Void

    var body: some View {
        let button = Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size < OverlayStyle.button ? 11 : 12, weight: .bold))
                .foregroundStyle(mark)
                .frame(width: size, height: size)
                .background(Circle().fill(fill))
                .contentShape(Circle())
        }
        Group {
            if liquid {
                button.buttonStyle(LiquidPress(on: true, shape: AnyShape(Circle())))
            } else {
                button.buttonStyle(.plain)
            }
        }
        .accessibilityLabel(label)
    }
}

// MARK: - Snapshots (dev)

private struct MeetingPillFrameKey: PreferenceKey {
    static var defaultValue: CGRect?
    static func reduce(value: inout CGRect?, nextValue: () -> CGRect?) { value = nextValue() ?? value }
}

enum MeetingSnapshots {
    /// Part of `kiwi-helper --overlay-snapshot <dir>`: the meeting panel in each state, light and dark, off screen.
    @MainActor
    static func write(to dir: URL) throws {
        let teams = MeetingApp(bundleId: "com.microsoft.teams2", name: "Teams")
        let samples: [(String, MeetingDetector.Panel)] = [
            ("suggest", .suggest(teams)),
            ("ask-ended", .askEnded(teams)),
            ("recording", .recording(app: teams, since: 0, minePaused: false)),
            ("recording-mine-paused", .recording(app: teams, since: 0, minePaused: true)),
        ]
        let variants = samples.flatMap { s in [(s.0, s.1, false)] + (s.0 == "recording" || s.0 == "suggest" ? [(s.0 + "-clicks", s.1, true)] : []) }
        for (name, panel, clicks) in variants {
            for scheme in [ColorScheme.light, .dark] {
                let state = MeetingViewState()
                state.visible = true
                state.panel = panel
                state.elapsed = "12:05"
                state.still = true
                state.noGlass = true
                state.showClicks = clicks
                let background = scheme == .dark
                    ? [Color(white: 0.28), Color(white: 0.08)]
                    : [Color(white: 0.96), Color(white: 0.72)]
                let view = MeetingView(state: state)
                    .environment(\.colorScheme, scheme)
                    .background(LinearGradient(colors: background, startPoint: .top, endPoint: .bottom))
                let renderer = ImageRenderer(content: view)
                renderer.scale = 2
                guard let image = renderer.nsImage, let tiff = image.tiffRepresentation,
                      let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { continue }
                try png.write(to: dir.appendingPathComponent("meeting-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                if clicks, scheme == .light {
                    // The sizes for the PR (spec #12845): the window against the part that takes the click.
                    let pill = state.contentFrame.map { "\(Int($0.width))×\(Int($0.height)) at (\(Int($0.minX)), \(Int($0.minY)))" } ?? "not measured"
                    FileHandle.standardError.write(Data("meeting \(name): panel \(Int(MeetingView.panelSize.width))×\(Int(MeetingView.panelSize.height)), clickable \(pill)\n".utf8))
                }
            }
        }
        // Spec #70 (T996): the band on hover, the icon minimized (recording and a question) and its expand on hover, in
        // the wider window. New files: the ones above stay as they were.
        let chrome: [(String, MeetingDetector.Panel, MeetingChrome)] = [
            ("hover-suggest", .suggest(teams), hovered(MeetingChrome())),
            ("hover-recording", .recording(app: teams, since: 0, minePaused: false), hovered(MeetingChrome())),
            ("min-recording", .recording(app: teams, since: 0, minePaused: false), MeetingChrome(minimized: true)),
            ("min-suggest", .suggest(teams), MeetingChrome(minimized: true)),
            ("min-suggest-expand", .suggest(teams), hovered(MeetingChrome(minimized: true))),
            ("min-recording-expand", .recording(app: teams, since: 0, minePaused: false), hovered(MeetingChrome(minimized: true))),
        ]
        for (name, panel, c) in chrome {
            for scheme in [ColorScheme.light, .dark] {
                let state = MeetingViewState()
                state.visible = true
                state.panel = panel
                state.elapsed = "12:05"
                state.still = true
                state.noGlass = true
                state.chrome = c
                state.kiwiColor = KiwiPalette.accent("kiwi-neon")
                let background = scheme == .dark
                    ? [Color(white: 0.28), Color(white: 0.08)]
                    : [Color(white: 0.96), Color(white: 0.72)]
                let view = MeetingWindowView(state: state)
                    .environment(\.colorScheme, scheme)
                    .background(LinearGradient(colors: background, startPoint: .top, endPoint: .bottom))
                let renderer = ImageRenderer(content: view)
                renderer.scale = 2
                guard let image = renderer.nsImage, let tiff = image.tiffRepresentation,
                      let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { continue }
                try png.write(to: dir.appendingPathComponent("meeting-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                if scheme == .light {
                    let text = { (r: CGRect?) in r.map { "\(Int($0.width))×\(Int($0.height)) at (\(Int($0.minX + MeetingWindow.side)), \(Int($0.minY)))" } ?? "not measured" }
                    let click = state.contentFrame.map { MeetingChrome.clickBox(content: $0, chrome: state.chrome) }
                    FileHandle.standardError.write(Data("meeting \(name): window \(Int(MeetingWindow.size.width))×\(Int(MeetingWindow.size.height)), box \(text(state.boxFrame)), clickable \(text(click))\n".utf8))
                }
            }
        }
    }

    private static func hovered(_ chrome: MeetingChrome) -> MeetingChrome {
        var c = chrome
        c.hover = true
        return c
    }
}
