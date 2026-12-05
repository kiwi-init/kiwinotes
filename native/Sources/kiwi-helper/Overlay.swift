import AppKit
import KiwiHelperCore
import SwiftUI

/// The dictation pill (T56, ADR 0005): a non-activating NSPanel at the bottom of the screen, above the
/// Dock. While listening it has ✕ (cancel) and ✓ (finish) buttons. It never becomes key or main, so the
/// app being dictated into keeps the focus and the keyboard, even after a click on a button.
/// Call everything on the main thread.
final class Overlay {
    /// Room above the pill for the live text (L22, issue #4); transparent and click-through like the rest.
    static let panelSize = CGSize(width: 440, height: 100)
    /// Transparent room under the pill for its shadow.
    static let pillBottom: CGFloat = 14

    /// ✕: throw the recording away.
    var onCancel: (() -> Void)?
    /// ✓: stop and transcribe, like letting go of the key.
    var onFinish: (() -> Void)?
    /// The pill came up (true) or left (false): the meeting panel steps aside meanwhile (R2). Also with the dictation in
    /// the island (`inIsland`), where nothing needs to step aside.
    var onVisibleChange: ((Bool) -> Void)?

    private let state = OverlayViewState()
    private var panel: NSPanel?
    private var model = OverlayModel()
    private var hideTimer: Timer?
    private var orderOutWork: DispatchWorkItem?
    private var mouseTimer: Timer?

    init() {
        state.onCancel = { [weak self] in self?.onCancel?() }
        state.onFinish = { [weak self] in self?.onFinish?() }
        island.onCancel = { [weak self] in self?.onCancel?() }
        island.onFinish = { [weak self] in self?.onFinish?() }
    }

    // MARK: The island (spec #1957, T2440)

    /// The dictation in the island. With the island on, the pill never opens: the same phases, bars and live text go to
    /// the island instead, and ✕/✓ come back here. Off, nothing changes.
    let island = IslandDictationViewState()
    private var islandChoice = IslandDictationChoice()
    /// Whether the island is on screen now (T2439). Read once when a dictation shows up: it stays where it began.
    var islandOn: () -> Bool = { false }
    /// The dictation in the island changed (it came, its phase or text changed, it left): the island presents it again,
    /// or dismisses it once `island.dictation` is hidden.
    var onIslandChange: (() -> Void)?
    /// Where the pill goes when it opens. Nil in the app: the screen with the mouse. The island's probe puts it off every
    /// screen, so a scene that misses the island never draws on the screen of whoever is at the Mac.
    var placePanel: ((NSPanel) -> Void)?
    /// The dictation showing now is in the island.
    private(set) var inIsland = false
    /// "Mostrar o texto enquanto eu falo" (spec #71), from the helper's `LiveTextSwitch`: off by default (harry #3093). The
    /// island reads it when a dictation starts; the pill never gets text with it off (no `LiveText` session).
    var liveText = false
    /// The pill's panel is on screen (the island's probe checks that it never is, with the island on).
    var pillOnScreen: Bool { panel?.isVisible == true }

    /// `config.set {island: {dictation}}`: the form, from the next thing drawn.
    func applyIsland(_ value: Any?) {
        islandChoice.apply(value)
        guard island.style != islandChoice.style else { return }
        island.style = islandChoice.style
        if inIsland { onIslandChange?() }
    }

    /// False in `--headless` (T1739): the pill never shows, nothing reaches the screen.
    var enabled = true

    /// `overlay.state` from the app, or the sidecar's own recording events.
    func set(_ phase: OverlayPhase, message: String? = nil) {
        guard enabled else { return }
        let wasVisible = model.isVisible
        model.set(phase, message: message, at: ProcessInfo.processInfo.systemUptime)
        // Where this dictation shows is decided when it shows up, before anything is drawn.
        if model.isVisible, !wasVisible { inIsland = islandOn() }
        publish()
        if model.isVisible, !wasVisible { show() }
        if !model.isVisible, wasVisible { hide() }
        scheduleHide()
        trackMouse(model.phase == .listening)
    }

    /// L22 (issue #4): what the person is saying, over the pill. Only while listening (the model drops it otherwise).
    func setLive(_ text: String?) {
        guard enabled, model.setLive(text) else { return }
        state.live = model.live
        if inIsland {
            island.dictation.setLive(model.live)
            onIslandChange?()
        }
    }

    /// `audio.level`; any thread.
    func push(level: Float) {
        DispatchQueue.main.async { [self] in
            guard model.phase == .listening else { return }
            model.push(level: level)
            if inIsland { island.bars.all = model.bars } else { state.bars = model.bars }
        }
    }

    private func publish() {
        // Hiding keeps the last visible phase on screen while it fades: switching to `.hidden` here would
        // swap the ✓ (or the error) for the waveform for the length of the fade.
        guard model.phase != .hidden else { return }
        state.phase = model.phase
        state.message = model.message
        state.live = model.live
        state.bars = model.bars
        if inIsland {
            island.dictation.set(model.phase, message: model.message, liveText: liveText)
            island.dictation.setLive(model.live)
            island.bars.all = model.bars
            onIslandChange?()
        }
    }

    private func scheduleHide() {
        hideTimer?.invalidate()
        hideTimer = nil
        guard let hideAt = model.hideAt else { return }
        let delay = max(0, hideAt - ProcessInfo.processInfo.systemUptime)
        hideTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            guard let self, self.model.tick(now: ProcessInfo.processInfo.systemUptime + 0.001) else { return }
            self.publish()
            self.hide()
            self.trackMouse(false)
        }
    }

    // MARK: Clicks

    /// The panel is wider and taller than the pill (room for an error message and the shadow). Taking
    /// clicks on all of it would block a strip of whatever is underneath, the Dock included, so it only
    /// takes them while the mouse is over the pill itself, and only while the buttons are there.
    private func trackMouse(_ on: Bool) {
        // In the island, the island takes the clicks on its own shape.
        guard on, !inIsland else {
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
        guard let panel, state.pillFrame != nil else { return }
        // The same rule as the meeting panel (spec #12845): only the pill takes the click.
        let over = OverlayLayout.takesClick(panel: panel.frame, pill: state.pillFrame, mouse: NSEvent.mouseLocation)
        if panel.ignoresMouseEvents == over { panel.ignoresMouseEvents = !over }
    }

    // MARK: Panel

    private func show() {
        orderOutWork?.cancel()
        if inIsland {
            // `publish` already put it in the island. The rest of the helper still hears that a dictation is on screen.
            onVisibleChange?(true)
            return
        }
        let panel = self.panel ?? makePanel()
        self.panel = panel
        if let placePanel {
            placePanel(panel)
        } else if let screen = Self.targetScreen() {
            let frame = OverlayLayout.frame(
                screen: screen.frame, visible: screen.visibleFrame,
                size: Self.panelSize, pillBottom: Self.pillBottom
            )
            panel.setFrame(frame, display: false)
        }
        state.visible = true
        panel.orderFrontRegardless() // shows without activating us or taking the key window
        onVisibleChange?(true)
    }

    private func hide() {
        if inIsland {
            island.dictation.set(.hidden, message: nil)
            onIslandChange?()
            onVisibleChange?(false)
            inIsland = false
            return
        }
        state.visible = false
        onVisibleChange?(false)
        // Let the way out play (on the glass, back into the drop, T3020), then take the panel off screen so it costs
        // nothing while idle.
        let work = DispatchWorkItem { [weak self] in self?.panel?.orderOut(nil) }
        orderOutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: work)
    }

    /// The screen the person is looking at: the one with the mouse.
    private static func targetScreen() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }

    private func makePanel() -> NSPanel {
        let panel = OverlayPanel(
            contentRect: CGRect(origin: .zero, size: Self.panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: true
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false // the pill draws its own, so the transparent area has none
        panel.ignoresMouseEvents = true // until the mouse is over the pill (trackMouse)
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        // Above normal windows and the Dock, on every Space and over full-screen apps.
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        let host = FirstClickHostingView(rootView: OverlayView(state: state))
        host.frame = CGRect(origin: .zero, size: Self.panelSize)
        panel.contentView = host
        return panel
    }
}

private final class OverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    /// AppKit keeps windows clear of where the Dock and the menu bar could be. `OverlayLayout` already
    /// placed the pill; keep that.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// The panel is never key, so without this the first click would only "focus" it and the button
/// would need a second one.
private final class FirstClickHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - SwiftUI

final class OverlayViewState: ObservableObject {
    @Published var visible = false
    @Published var phase: OverlayPhase = .hidden
    @Published var message: String?
    /// L22: the live text over the pill.
    @Published var live: String?
    @Published var bars: [Float] = Array(repeating: 0, count: 13)
    /// Where the pill is inside the panel (top-left based), for `Overlay.updateMouse`. Not published:
    /// nothing on screen depends on it.
    var pillFrame: CGRect?
    var onCancel: () -> Void = {}
    var onFinish: () -> Void = {}
}

/// Colors and motion. The pill is dark over anything, like the reference harry picked (#262); the
/// accent and danger colors and the springs come from `app/ui/src/styles/tokens.css`.
enum OverlayStyle {
    static let accent = Color(red: 0x8C / 255, green: 0xC4 / 255, blue: 0x6A / 255) // --accent (dark)
    static let danger = Color(red: 1, green: 0x69 / 255, blue: 0x61 / 255) // --danger (dark)
    static let text = Color(red: 0xF5 / 255, green: 0xF5 / 255, blue: 0xF7 / 255)
    static let fill = Color(red: 0x12 / 255, green: 0x12 / 255, blue: 0x14 / 255).opacity(0.94)
    static let border = Color.white.opacity(0.14)
    static let wave = Color.white
    static let cancelFill = Color.white.opacity(0.22)
    static let finishFill = Color.white
    static let finishMark = Color(red: 0x12 / 255, green: 0x12 / 255, blue: 0x14 / 255)
    /// --pop: a lively spring with a little overshoot, for showing up and for marks.
    static let pop = Animation.spring(response: 0.35, dampingFraction: 0.68)
    /// --glide: the pill changing width between states.
    static let glide = Animation.spring(response: 0.48, dampingFraction: 0.82)
    /// --fast with --ease, for fading out.
    static let fade = Animation.timingCurve(0.32, 0.72, 0, 1, duration: 0.16)
    static let height: CGFloat = 40
    static let button: CGFloat = 28
}

private struct PillFrameKey: PreferenceKey {
    static var defaultValue: CGRect?
    static func reduce(value: inout CGRect?, nextValue: () -> CGRect?) { value = nextValue() ?? value }
}

struct OverlayView: View {
    @ObservedObject var state: OverlayViewState
    /// Spec #33 (T538): the liquid glass on macOS 26, unless "Reduce transparency" is on (`KiwiGlass`). Off, the pill is
    /// exactly today's (`today`).
    @ObservedObject var glass = KiwiGlass.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if glass.on, #available(macOS 26, *) {
            GlassOverlayView(state: state)
        } else {
            today
        }
    }

    /// The pill before the glass (harry #519, D3 a): dark over anything (#262).
    private var today: some View {
        VStack(spacing: 8) {
            Spacer(minLength: 0)
            if let live = state.live, state.phase == .listening {
                LiveCaption(text: live)
                    .opacity(state.visible ? 1 : 0)
                    .transition(.opacity)
            }
            pill
                .opacity(state.visible ? 1 : 0)
                .scaleEffect(state.visible || reduceMotion ? 1 : 0.86, anchor: .bottom)
                .offset(y: state.visible || reduceMotion ? 0 : 6)
                .animation(state.visible ? (reduceMotion ? OverlayStyle.fade : OverlayStyle.pop) : OverlayStyle.fade, value: state.visible)
                .padding(.bottom, Overlay.pillBottom)
        }
        .frame(width: Overlay.panelSize.width, height: Overlay.panelSize.height)
        .coordinateSpace(name: "panel")
        .onPreferenceChange(PillFrameKey.self) { state.pillFrame = $0 }
    }

    private var pill: some View {
        content
            .padding(.horizontal, state.phase == .listening ? 6 : 14)
            .frame(height: OverlayStyle.height)
            .background(
                Capsule(style: .continuous)
                    .fill(OverlayStyle.fill)
                    .overlay(Capsule(style: .continuous).strokeBorder(OverlayStyle.border, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
            )
            .background(GeometryReader { g in
                Color.clear.preference(key: PillFrameKey.self, value: g.frame(in: .named("panel")))
            })
            .animation(reduceMotion ? nil : OverlayStyle.glide, value: state.phase)
    }

    @ViewBuilder
    private var content: some View {
        switch state.phase {
        case .listening, .hidden:
            HStack(spacing: 10) {
                RoundButton(
                    symbol: "xmark", fill: OverlayStyle.cancelFill, mark: .white,
                    label: OverlayText.cancel, action: state.onCancel
                )
                Waveform(bars: state.bars, reduceMotion: reduceMotion)
                RoundButton(
                    symbol: "checkmark", fill: OverlayStyle.finishFill, mark: OverlayStyle.finishMark,
                    label: OverlayText.finish, action: state.onFinish
                )
            }
            .transition(.opacity)
        case .processing:
            ThinkingDots(reduceMotion: reduceMotion)
                .transition(.opacity)
        case .done:
            if let message = state.message {
                // Done, with something to know (secure input left the text on the clipboard, #224).
                HStack(spacing: 8) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(OverlayStyle.accent)
                    Text(message)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(OverlayStyle.text)
                        .lineLimit(1)
                }
                .fixedSize()
                .transition(.opacity)
            } else {
                Image(systemName: "checkmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(OverlayStyle.accent)
                    .transition(reduceMotion ? .opacity : .scale(scale: 0.4).combined(with: .opacity))
            }
        case .error:
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(OverlayStyle.danger)
                Text(state.message ?? OverlayText.generic)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(OverlayStyle.text)
                    .lineLimit(1)
            }
            .fixedSize() // as wide as the message; the model already caps its length
            .transition(.opacity)
        }
    }
}

// MARK: - The pill on the liquid glass (spec #33, T538)

/// The pill's colors on the glass (harry #511, scene 1): the glass follows the Mac's theme, so the text is the system's
/// (`.primary`); the bars are a fixed white or black, because the system's color turns "vibrant" on the glass and the bars
/// faded out. The ✓ and the error keep today's green and red, a shade darker on the light glass.
enum GlassPillStyle {
    static func accent(_ s: ColorScheme) -> Color { s == .dark ? OverlayStyle.accent : Color(red: 0x3F / 255, green: 0x8F / 255, blue: 0x2A / 255) }
    static func danger(_ s: ColorScheme) -> Color { s == .dark ? OverlayStyle.danger : Color(red: 0xD1 / 255, green: 0x34 / 255, blue: 0x2A / 255) }
    static func wave(_ s: ColorScheme) -> Color { s == .dark ? .white : Color.black.opacity(0.85) }
    static func finishMark(_ s: ColorScheme) -> Color { s == .dark ? OverlayStyle.finishMark : .white }
    static func cancelFill(_ s: ColorScheme) -> Color { Color.primary.opacity(0.12) }
    /// How close the live text and the pill get before their glass melts into one (`GlassEffectContainer`).
    static let fuse: CGFloat = 14
    /// The drop the pill comes out of and goes back into (spec #1942, T3020; the lab's `PilulaInteirica`).
    static let drop: CGFloat = LiquidPlan.dropSide
}

/// The pill's glass at its size, or squeezed into the drop (spec #1942, T3020): the frame, the clip and the glass are one
/// piece, so the glass itself grows out of the drop and goes back into it. The content keeps its size inside and is
/// cut by the glass, so nothing ever shows outside it. `shown` false: no frame for the clicks.
///
/// The size is the content's, measured and set as a frame with `motion`: a size that only follows the content changes
/// at once, and the piece has to close on the ✓ (or open for a message) with the spring.
@available(macOS 26, *)
private struct PillGlass: ViewModifier {
    let drop: Bool
    let shown: Bool
    let motion: Animation
    /// "Reduce motion": no drop; the size goes in the short ease (`motion` is the `esmaecer` then), and only the size the
    /// pill comes back with, still hidden, is set at once (harry #3012; in one frame it was a cut, T3020 rodada 1).
    var still = false
    @State private var size: CGSize?
    /// The pill was hidden since the last size: the next one is set at once with "Reduce motion".
    @State private var fresh = true

    func body(content: Content) -> some View {
        content
            .fixedSize()
            .onGeometryChange(for: CGSize.self) { $0.size } action: { new in
                if size == nil || (still && fresh) { size = new } else if new != size { withAnimation(motion) { size = new } }
                if shown { fresh = false }
            }
            .onChange(of: shown) { _, now in
                // Shown, the size it came back with is already set (the geometry runs in the same pass).
                if now { DispatchQueue.main.async { fresh = false } } else { fresh = true }
            }
            .opacity(drop ? 0 : 1)
            .frame(width: drop ? GlassPillStyle.drop : size?.width, height: drop ? GlassPillStyle.drop : size?.height)
            .clipShape(Capsule(style: .continuous))
            .glassEffect(.regular.interactive(), in: Capsule(style: .continuous))
            .background(GeometryReader { g in
                Color.clear.preference(key: PillFrameKey.self, value: shown ? g.frame(in: .named("panel")) : nil)
            })
    }
}

/// The pill on the glass, macOS 26 (harry #511): the same sizes, buttons and states as today, on the `regular` glass of
/// the system, which follows the Mac's theme. The error has a red outline, because a red tint hardly shows on the glass.
///
/// The liquid glass of spec #1942 (harry #2995, lead #3124, T3020), with the approved springs (`LiquidMotion`):
/// - one piece, with ✕, the waves and ✓ inside; it comes out of a drop (`surgir`) and goes back into it (`fechar`);
/// - the ✓ of the end: the piece closes on it, a 40 pt circle (`fechar`);
/// - the buttons have the touch (`LiquidPress`): they grow a little, light up and come back with a bounce;
/// - the live text (off by default, #3093) stays its own piece over the pill, as before, and comes out with the spring;
/// - "Reduce motion": everything fades in place, in 0.2 s, without bounce (harry #3012).
@available(macOS 26, *)
struct GlassOverlayView: View {
    @ObservedObject var state: OverlayViewState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Namespace private var glass
    /// The phase and the message whose content is drawn: they follow the state, and a new content gives way to the next
    /// one in a crossfade in the time of the frame, like the meeting (T3021): never the glass empty in one frame (T3020,
    /// rodada 1).
    @State private var drawn = Drawn(phase: .hidden, message: nil)

    private var still: Bool { LiquidMotion.reduced(reduceMotion) }

    private struct Drawn: Equatable {
        var phase: OverlayPhase
        var message: String?
    }

    var body: some View {
        GlassEffectContainer(spacing: GlassPillStyle.fuse) {
            VStack(spacing: 8) {
                Spacer(minLength: 0)
                if state.visible, let live = state.live, state.phase == .listening {
                    GlassLiveCaption(text: live, motion: LiquidMotion.anim(LiquidMotion.crescer, reduceMotion: still))
                        .glassEffectID("live", in: glass)
                        // `materialize`: the glass itself fades in and out with the text. With `identity` only the text
                        // faded, and the glass came and went in one frame (T3020, rodada 1).
                        .glassEffectTransition(.materialize)
                        .transition(still ? .opacity : .scale(scale: 0.5, anchor: .bottom).combined(with: .opacity))
                }
                // Always here: hidden, it is the drop, out of sight (the panel leaves the screen after the way back).
                pill
                    .modifier(PillGlass(drop: LiquidDrop.progress(shown: state.visible, reduceMotion: still) < 1, shown: state.visible,
                                        motion: LiquidMotion.animation(LiquidDrop.pillPhase(state.phase, reduceMotion: still)), still: still))
                    .glassEffectID("pill", in: glass)
            }
            .padding(.bottom, Overlay.pillBottom)
        }
        // The fade on the whole container: inside it, the container draws the glass and a piece's own opacity doesn't
        // reach it (the hidden drop stayed in sight, T3020).
        .animation(Self.fade(state.visible, reduceMotion: still)) { $0.opacity(state.visible ? 1 : 0) }
        .frame(width: Overlay.panelSize.width, height: Overlay.panelSize.height)
        .coordinateSpace(name: "panel")
        .onPreferenceChange(PillFrameKey.self) { state.pillFrame = $0 }
        .animation(LiquidMotion.animation(LiquidDrop.pillPhase(state.phase, reduceMotion: still)), value: state.phase)
        .animation(LiquidMotion.anim(state.live == nil ? LiquidMotion.fechar : LiquidMotion.surgir, reduceMotion: still), value: state.live == nil)
        .animation(LiquidMotion.animation(LiquidDrop.step(shown: state.visible, reduceMotion: still)), value: state.visible)
        .onAppear { drawn = Drawn(phase: state.phase, message: state.message) }
        .onChange(of: Drawn(phase: state.phase, message: state.message)) { _, now in
            if Self.kind(now) == Self.kind(drawn) {
                drawn = now
            } else {
                withAnimation(LiquidMotion.crossfade(reduceMotion: still)) { drawn = now }
            }
        }
    }

    /// Which content shows: a new one fades in (the message of the error changes inside the same one).
    private static func kind(_ d: Drawn) -> String {
        switch d.phase {
        case .listening, .hidden: return "listening"
        case .processing: return "processing"
        case .done: return d.message == nil ? "done" : "done-message"
        case .error: return "error"
        }
    }

    /// The fade of the pill itself (`LiquidDrop.fade`): at once out of the drop, at the end of the way back.
    static func fade(_ visible: Bool, reduceMotion: Bool) -> Animation {
        let f = LiquidDrop.fade(shown: visible, reduceMotion: reduceMotion)
        return (visible ? Animation.easeOut(duration: f.duration) : .easeIn(duration: f.duration)).delay(f.delay)
    }

    /// The ✓ of the end with no message: the piece closes on it, a circle as tall as the pill.
    private var closesOnTheCheck: Bool { state.phase == .done && state.message == nil }

    private var pill: some View {
        shownContent
            .padding(.horizontal, state.phase == .listening ? 6 : (closesOnTheCheck ? 0 : 14))
            .frame(minWidth: closesOnTheCheck ? OverlayStyle.height : nil)
            .frame(height: OverlayStyle.height)
            // The outline goes with the content, over the glass: after the `glassEffect`, it fell under it and hardly showed.
            .overlay {
                if state.phase == .error {
                    Capsule(style: .continuous).strokeBorder(GlassPillStyle.danger(scheme), lineWidth: 1.5)
                }
            }
    }

    /// The place and the measure come from the new content alone, hidden; on top, the old one fades out and the new one
    /// in, cut by the glass that moves (the same as the meeting, T3021). Going in one frame left the glass empty, at the
    /// full width, before it closed (T3020, rodada 1).
    private var shownContent: some View {
        content(Drawn(phase: state.phase, message: state.message), layout: true)
            .hidden()
            .overlay {
                ZStack {
                    content(drawn, layout: false)
                        .id(Self.kind(drawn))
                        .transition(.opacity)
                }
            }
    }

    /// The content of a phase. `layout`: only the hidden copy that gives the size, still (the waves at rest, the dots
    /// without their loop), so it costs nothing to draw.
    @ViewBuilder
    private func content(_ d: Drawn, layout: Bool) -> some View {
        switch d.phase {
        case .listening, .hidden:
            HStack(spacing: 10) {
                RoundButton(
                    symbol: "xmark", fill: GlassPillStyle.cancelFill(scheme), mark: .primary,
                    label: OverlayText.cancel, liquid: true, action: state.onCancel
                )
                Waveform(bars: layout ? Array(repeating: 0, count: state.bars.count) : state.bars,
                         reduceMotion: reduceMotion || layout, color: GlassPillStyle.wave(scheme))
                RoundButton(
                    symbol: "checkmark", fill: GlassPillStyle.accent(scheme), mark: GlassPillStyle.finishMark(scheme),
                    label: OverlayText.finish, liquid: true, action: state.onFinish
                )
            }
        case .processing:
            ThinkingDots(reduceMotion: reduceMotion || layout, color: .primary)
        case .done:
            if let message = d.message {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(GlassPillStyle.accent(scheme))
                    Text(message)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                }
                .fixedSize()
            } else {
                Image(systemName: "checkmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(GlassPillStyle.accent(scheme))
                    .frame(width: OverlayStyle.height, height: OverlayStyle.height)
                    // Only the crossfade: the piece is what closes on it. A scale here took the glass down with it (T3020).
            }
        case .error:
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(GlassPillStyle.danger(scheme))
                Text(d.message ?? OverlayText.generic)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
            }
            .fixedSize()
        }
    }
}

/// The live text on the glass: the same line as `LiveCaption`, with the system's text color on its own piece of glass.
@available(macOS 26, *)
struct GlassLiveCaption: View {
    let text: String
    /// How the glass follows a longer text: the `crescer` spring, or the short ease with "Reduce motion". A size that
    /// only follows the text changes in one frame (T3020, rodada 1).
    var motion: Animation = LiquidMotion.crescer
    @State private var width: CGFloat?

    private static let inset: CGFloat = 14
    private static let widest = Overlay.panelSize.width - 24 - 2 * inset

    var body: some View {
        Text(text)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(.primary)
            .lineLimit(1)
            .truncationMode(.head)
            .frame(maxWidth: Self.widest, alignment: .trailing)
            .fixedSize()
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { new in
                if width == nil { width = new } else if new != width { withAnimation(motion) { width = new } }
            }
            // The new word comes in a fade, in the time of the glass.
            .contentTransition(.opacity)
            .animation(motion, value: text)
            .frame(width: width, alignment: .trailing)
            .padding(.horizontal, Self.inset)
            .padding(.vertical, 7)
            .clipShape(Capsule(style: .continuous))
            .glassEffect(.regular, in: Capsule(style: .continuous))
            .accessibilityAddTraits(.updatesFrequently)
    }
}

/// L22 (issue #4): the words being said, on one line over the pill. The head goes first ("…"), so the newest words are
/// always in sight; the pill's dark fill, so it reads over anything.
struct LiveCaption: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(OverlayStyle.text)
            .lineLimit(1)
            .truncationMode(.head)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(
                Capsule(style: .continuous)
                    .fill(OverlayStyle.fill)
                    .overlay(Capsule(style: .continuous).strokeBorder(OverlayStyle.border, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.3), radius: 8, y: 3)
            )
            .frame(maxWidth: Overlay.panelSize.width - 24)
            .animation(nil, value: text)
            .accessibilityAddTraits(.updatesFrequently)
    }
}

/// ✕ and ✓: round, one tap.
struct RoundButton: View {
    let symbol: String
    let fill: Color
    let mark: Color
    let label: String
    /// On the glass pill (spec #1942, T3020): the touch of the liquid glass (`LiquidPress`), not today's press.
    var liquid = false
    let action: () -> Void
    @State private var pressed = false

    var body: some View {
        if liquid {
            button.buttonStyle(LiquidPress(on: true, shape: AnyShape(Circle()), grow: 1.12))
        } else {
            button.buttonStyle(PressScale())
        }
    }

    private var button: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(mark)
                .frame(width: OverlayStyle.button, height: OverlayStyle.button)
                .background(Circle().fill(fill))
                .contentShape(Circle())
        }
        .accessibilityLabel(label)
    }
}

private struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.9 : 1)
            .animation(.spring(response: 0.2, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

/// White bars, mirrored around the middle one (`OverlayModel.bars`).
struct Waveform: View {
    let bars: [Float]
    let reduceMotion: Bool
    /// White on today's dark pill; on the glass, a fixed color by the theme (`GlassPillStyle.wave`).
    var color: Color = OverlayStyle.wave

    var body: some View {
        HStack(alignment: .center, spacing: 3) {
            ForEach(bars.indices, id: \.self) { i in
                Capsule(style: .continuous)
                    .fill(color)
                    .frame(width: 3, height: max(4, CGFloat(bars[i]) * 22))
            }
        }
        .frame(height: 22)
        .animation(reduceMotion ? nil : .spring(response: 0.18, dampingFraction: 0.8), value: bars)
    }
}

/// Three dots breathing in turn while the text is transcribed and cleaned.
struct ThinkingDots: View {
    let reduceMotion: Bool
    var color: Color = OverlayStyle.wave
    @State private var phase = false

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<3) { i in
                Circle()
                    .fill(color)
                    .frame(width: 6, height: 6)
                    .opacity(reduceMotion ? 0.8 : (phase ? 1 : 0.3))
                    .scaleEffect(reduceMotion ? 1 : (phase ? 1 : 0.7))
                    .animation(
                        reduceMotion ? nil : .easeInOut(duration: 0.5).repeatForever().delay(Double(i) * 0.15),
                        value: phase
                    )
            }
        }
        .onAppear { phase = true }
    }
}

// MARK: - Snapshots (dev)

enum OverlaySnapshots {
    /// `kiwi-helper --overlay-snapshot <dir>`: one PNG per state, rendered off screen. To look at the
    /// pill without a microphone or Screen Recording permission.
    @MainActor
    static func write(to dir: URL) throws {
        func listening(_ levels: [Float]) -> [Float] {
            var m = OverlayModel()
            m.set(.listening, at: 0)
            levels.forEach { m.push(level: $0) }
            return m.bars
        }
        let speech = listening([0.1, 0.5, 0.3, 0.8, 0.6, 1, 0.4])
        let samples: [(String, OverlayPhase, String?, [Float])] = [
            ("listening-quiet", .listening, nil, listening(Array(repeating: 0.02, count: 7))),
            ("listening-speech", .listening, nil, speech),
            ("processing", .processing, nil, []),
            ("done", .done, nil, []),
            ("done-message", .done, HelperLocale.code == "en" ? "The text is on the clipboard too" : "O texto também ficou no clipboard", []), // i18n-ok: a mensagem vem do app
            ("error", .error, OverlayText.error("no_input_device"), []),
            ("error-mic-busy", .error, MicBusy.message(app: "Chrome"), []),
        ]
        // L22: the live text, short and long (the head is cut). Made-up sentences.
        let en = HelperLocale.code == "en"
        let live: [(String, String)] = [
            ("listening-live", en ? "Let's move the meeting to" : "Vamos passar a reunião para"), // i18n-ok: exemplo inventado do print
            ("listening-live-long", en ? "and then we send the draft to Ana before Friday so she can read it over the weekend" // i18n-ok: exemplo inventado do print
                : "e depois mandamos o rascunho para a Ana antes de sexta para ela ler com calma no fim de semana"), // i18n-ok: exemplo inventado do print
        ]
        let all = samples.map { ($0.0, $0.1, $0.2, $0.3, String?.none) } + live.map { ($0.0, OverlayPhase.listening, String?.none, speech, Optional($0.1)) }
        for (name, phase, message, bars, liveText) in all {
            let state = OverlayViewState()
            state.visible = true
            state.phase = phase
            state.message = message
            state.live = liveText
            if !bars.isEmpty { state.bars = bars }
            let view = OverlayView(state: state)
                .background(LinearGradient(colors: [Color(white: 0.92), Color(white: 0.55)], startPoint: .top, endPoint: .bottom))
            let renderer = ImageRenderer(content: view)
            renderer.scale = 2
            guard let image = renderer.nsImage, let tiff = image.tiffRepresentation,
                  let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { continue }
            try png.write(to: dir.appendingPathComponent("overlay-\(name).png"))
        }
    }
}
