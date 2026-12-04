import AppKit
import KiwiHelperCore
import SwiftUI

/// L26 (T6910): "Adicionar ao dicionário? Cilo → SILO", with "Agora não" and "Adicionar", where the pill shows up. A
/// non-activating panel like the meeting one (ADR 0005): it never takes the focus or the keyboard from the field the
/// person is fixing. It sits above the meeting panel when that one is on screen. Call it on the main thread.
///
/// Spec #71 B (T601): the Service's card ("Cilo → [Silo]") has a field for the right word, so only that card takes the
/// keyboard (`LearnCard.takesKeyboard`), and gives it back when it closes. ↩ adds, Esc leaves.
final class LearnPanel {
    var onAnswer: ((LearnAnswer) -> Void)?
    /// The Service's card: ↩ or "Adicionar" (with the field's word), Esc or "Agora não".
    var onAsk: ((LearnAskAnswer) -> Void)?
    /// False in `--headless`: nothing reaches the screen.
    var enabled = true
    /// How far above the pill's place the card goes (the meeting panel's height while it is up).
    var lift: () -> CGFloat = { 0 }

    private let state = LearnViewState()
    private var panel: LearnNSPanel?
    private var orderOutWork: DispatchWorkItem?
    private var mouseTimer: Timer?

    init() {
        state.onAnswer = { [weak self] in self?.onAnswer?($0) }
        state.onAsk = { [weak self] in self?.onAsk?($0) }
    }

    func show(_ card: LearnCard?) {
        guard enabled else { return }
        switch card {
        case let .offer(offer):
            state.ask = nil
            state.offer = offer
            present(keyboard: false)
        case let .ask(ask):
            if state.ask != ask { state.text = ask.prefill }
            state.ask = ask
            present(keyboard: true)
        case nil:
            dismiss()
        }
    }

    private func present(keyboard: Bool) {
        orderOutWork?.cancel()
        let panel = self.panel ?? makePanel()
        self.panel = panel
        panel.takesKeyboard = keyboard
        if let screen = Self.targetScreen() {
            var frame = OverlayLayout.frame(screen: screen.frame, visible: screen.visibleFrame, size: LearnView.panelSize, pillBottom: LearnView.bottom)
            frame.origin.y += lift()
            panel.setFrame(frame, display: false)
        }
        state.visible = true
        panel.orderFrontRegardless()
        trackMouse(true)
        if keyboard {
            // The field is the only way in: key without activating the helper, the word ready to be typed over.
            panel.makeKey()
            DispatchQueue.main.async { [weak panel] in (panel?.firstResponder as? NSText)?.selectAll(nil) }
        } else if panel.isKeyWindow {
            panel.resignKey()
        }
    }

    private func dismiss() {
        guard state.visible else { return }
        state.visible = false
        trackMouse(false)
        // The keyboard goes back to the app the person was in.
        if let panel, panel.takesKeyboard {
            panel.takesKeyboard = false
            panel.resignKey()
        }
        let work = DispatchWorkItem { [weak self] in self?.panel?.orderOut(nil) }
        orderOutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }

    /// The same cause as the meeting panel (spec #12845): the panel is 480×92 and the card is smaller, so it only takes
    /// clicks while the mouse is over the card (`OverlayLayout.takesClick`).
    private func trackMouse(_ on: Bool) {
        guard on else {
            mouseTimer?.invalidate()
            mouseTimer = nil
            panel?.ignoresMouseEvents = true
            return
        }
        guard mouseTimer == nil else { return }
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.updateMouse() }
        RunLoop.main.add(timer, forMode: .common)
        mouseTimer = timer
        updateMouse()
    }

    private func updateMouse() {
        guard let panel else { return }
        let take = OverlayLayout.takesClick(panel: panel.frame, pill: state.cardFrame, mouse: NSEvent.mouseLocation)
        if panel.ignoresMouseEvents == take { panel.ignoresMouseEvents = !take }
    }

    private static func targetScreen() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }

    private func makePanel() -> LearnNSPanel {
        let panel = LearnNSPanel(
            contentRect: CGRect(origin: .zero, size: LearnView.panelSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: true
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true // until the mouse is over the card (trackMouse)
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        let host = LearnHostingView(rootView: LearnView(state: state))
        host.frame = CGRect(origin: .zero, size: LearnView.panelSize)
        panel.contentView = host
        return panel
    }
}

final class LearnNSPanel: NSPanel {
    /// Only the Service's card (spec #71 B): the dictation's card never takes the keyboard.
    var takesKeyboard = false
    override var canBecomeKey: Bool { takesKeyboard }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// Never key, so the first click has to count.
private final class LearnHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class LearnViewState: ObservableObject {
    @Published var visible = false
    @Published var offer = LearnOffer(from: "", to: "")
    /// The Service's request (spec #71 B), and the field's text.
    @Published var ask: LearnAsk?
    @Published var text = ""
    var onAnswer: (LearnAnswer) -> Void = { _ in }
    var onAsk: (LearnAskAnswer) -> Void = { _ in }
    /// Where the card is inside the panel (top-left based), for `LearnPanel.updateMouse`.
    var cardFrame: CGRect?
}

private struct LearnCardFrameKey: PreferenceKey {
    static var defaultValue: CGRect?
    static func reduce(value: inout CGRect?, nextValue: () -> CGRect?) { value = nextValue() ?? value }
}

enum LearnText {
    static var title: String { HelperLocale.text("learn.title") }
    static var notNow: String { HelperLocale.text("learn.notNow") }
    static var add: String { HelperLocale.text("learn.add") }
    static var field: String { HelperLocale.text("learn.ask.field") }
    static func swap(_ offer: LearnOffer) -> String { "\(offer.from) → \(offer.to)" }
}

struct LearnView: View {
    static let panelSize = CGSize(width: 480, height: 92)
    /// Transparent room under the card for its shadow.
    static let bottom: CGFloat = 14

    /// The card's corner on the glass (harry #513): a little rounder than today's 14, like the panels of macOS 26.
    static let glassRadius: CGFloat = 18

    @ObservedObject var state: LearnViewState
    /// Spec #33 (T538): the liquid glass on macOS 26 (`KiwiGlass`); off, the card is exactly today's.
    @ObservedObject var glass = KiwiGlass.shared
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack {
            Spacer(minLength: 0)
            surface
                .background(GeometryReader { g in
                    Color.clear.preference(key: LearnCardFrameKey.self, value: g.frame(in: .named("learn")))
                })
                .opacity(state.visible ? 1 : 0)
                .scaleEffect(state.visible || reduceMotion ? 1 : 0.9, anchor: .bottom)
                .offset(y: state.visible || reduceMotion ? 0 : 6)
                .animation(state.visible ? (reduceMotion ? OverlayStyle.fade : OverlayStyle.pop) : OverlayStyle.fade, value: state.visible)
                .padding(.bottom, Self.bottom)
        }
        .frame(width: Self.panelSize.width, height: Self.panelSize.height)
        .coordinateSpace(name: "learn")
        .onPreferenceChange(LearnCardFrameKey.self) { state.cardFrame = $0 }
    }

    @ViewBuilder
    private var surface: some View {
        if glass.on, #available(macOS 26, *) {
            glassCard
        } else {
            card
        }
    }

    /// Today's card, solid: the dictation's offer, or the Service's request (spec #71 B).
    @ViewBuilder private var card: some View {
        if let ask = state.ask { solid(askContent(ask, onGlass: false)) } else { solid(offerContent(onGlass: false)) }
    }

    /// The card on the glass (harry #513, scene 3): the same icon, texts and buttons, on the `regular` glass, which follows
    /// the Mac's theme. The texts take the system's colors (they read on the 4 backgrounds of the proposal), and the glass
    /// draws its own edge and shadow. The Service's card too (#980), with its field.
    @available(macOS 26, *)
    @ViewBuilder private var glassCard: some View {
        if let ask = state.ask { onGlass(askContent(ask, onGlass: true)) } else { onGlass(offerContent(onGlass: true)) }
    }

    /// Today's surface: the solid fill, the hairline and the shadow.
    private func solid(_ content: some View) -> some View {
        content
            .padding(.leading, 14)
            .padding(.trailing, 10)
            .frame(height: 56)
            .fixedSize()
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(MeetingStyle.surface(scheme))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(MeetingStyle.border(scheme), lineWidth: 0.5))
                    .shadow(color: .black.opacity(scheme == .dark ? 0.45 : 0.16), radius: 12, y: 4)
            )
    }

    @available(macOS 26, *)
    private func onGlass(_ content: some View) -> some View {
        content
            .padding(.leading, 16)
            .padding(.trailing, 10)
            .frame(height: 56)
            .fixedSize()
            .glassEffect(.regular.interactive(), in: RoundedRectangle(cornerRadius: Self.glassRadius, style: .continuous))
    }

    /// The text colors: the system's on the glass, today's solid ones off it.
    private func primary(_ onGlass: Bool) -> AnyShapeStyle { onGlass ? AnyShapeStyle(.primary) : AnyShapeStyle(MeetingStyle.text(scheme)) }
    private func secondary(_ onGlass: Bool) -> AnyShapeStyle { onGlass ? AnyShapeStyle(.secondary) : AnyShapeStyle(MeetingStyle.text2(scheme)) }
    private func notNowButton(onGlass: Bool, _ action: @escaping () -> Void) -> some View {
        MeetingButton(label: LearnText.notNow,
                      fill: onGlass ? Color.primary.opacity(0.1) : MeetingStyle.quiet(scheme),
                      text: onGlass ? .primary : MeetingStyle.text(scheme),
                      action: action)
    }

    private var icon: some View {
        Image(systemName: "character.book.closed")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(MeetingStyle.accent(scheme))
    }

    /// The dictation's offer: "Cilo → SILO".
    private func offerContent(onGlass: Bool) -> some View {
        HStack(spacing: 12) {
            icon
            VStack(alignment: .leading, spacing: 2) {
                Text(LearnText.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(primary(onGlass))
                Text(LearnText.swap(state.offer))
                    .font(.system(size: 12))
                    .foregroundStyle(secondary(onGlass))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: 220, alignment: .leading)
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 20)
            notNowButton(onGlass: onGlass) { state.onAnswer(.notNow) }
            MeetingButton(label: LearnText.add, fill: MeetingStyle.accent(scheme), text: MeetingStyle.onAccent(scheme)) {
                state.onAnswer(.add)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(LearnText.title) \(LearnText.swap(state.offer))")
    }

    /// The Service's card (spec #71 B): "Cilo →" and the field with the right word. ↩ adds, Esc leaves.
    private func askContent(_ ask: LearnAsk, onGlass: Bool) -> some View {
        HStack(spacing: 12) {
            icon
            VStack(alignment: .leading, spacing: 3) {
                Text(LearnText.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(primary(onGlass))
                HStack(spacing: 6) {
                    Text("\(ask.word) →")
                        .font(.system(size: 12))
                        .foregroundStyle(secondary(onGlass))
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .frame(maxWidth: 110, alignment: .leading)
                        .fixedSize(horizontal: true, vertical: false)
                    TextField(LearnText.field, text: $state.text)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12))
                        .frame(width: 140)
                        .onSubmit { state.onAsk(.add(state.text)) }
                        .onExitCommand { state.onAsk(.notNow) }
                        .accessibilityLabel(LearnText.field)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 16)
            notNowButton(onGlass: onGlass) { state.onAsk(.notNow) }
            MeetingButton(label: LearnText.add, fill: MeetingStyle.accent(scheme), text: MeetingStyle.onAccent(scheme)) {
                state.onAsk(.add(state.text))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(LearnText.title) \(ask.word)")
    }
}

// MARK: - Snapshots (dev)

enum LearnSnapshots {
    /// The view drawn by AppKit in a hosting view that is never put in a window: `ImageRenderer` can't draw the
    /// Service card's text field (an AppKit control) and leaves a placeholder in its place.
    @MainActor
    static func render<V: View>(_ view: V, dark: Bool, scale: CGFloat = 2) -> Data? {
        let host = NSHostingView(rootView: view)
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        host.frame = CGRect(origin: .zero, size: host.fittingSize)
        host.layoutSubtreeIfNeeded()
        guard host.bounds.width > 0, host.bounds.height > 0,
              let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(host.bounds.width * scale), pixelsHigh: Int(host.bounds.height * scale),
                                         bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        else { return nil }
        rep.size = host.bounds.size
        host.cacheDisplay(in: host.bounds, to: rep)
        return rep.representation(using: .png, properties: [:])
    }

    /// Part of `kiwi-helper --overlay-snapshot <dir>`: the card, light and dark, off screen.
    @MainActor
    static func write(to dir: URL) throws {
        // The dictation's offer, and the Service's card (spec #71 B, T601) with the field filled.
        let samples: [(String, LearnCard)] = [
            ("cilo", .offer(LearnOffer(from: "Cilo", to: "SILO"))),
            ("long", .offer(LearnOffer(from: "cube control get", to: "kubectl get"))),
            ("ask", .ask(LearnAsk(word: "recieve", prefill: "receive"))),
        ]
        for (name, card) in samples {
            for scheme in [ColorScheme.light, .dark] {
                let state = LearnViewState()
                state.visible = true
                switch card {
                case let .offer(offer): state.offer = offer
                case let .ask(ask):
                    state.ask = ask
                    state.text = ask.prefill
                }
                let background = scheme == .dark
                    ? [Color(white: 0.28), Color(white: 0.08)]
                    : [Color(white: 0.96), Color(white: 0.72)]
                let view = LearnView(state: state)
                    .environment(\.colorScheme, scheme)
                    .background(LinearGradient(colors: background, startPoint: .top, endPoint: .bottom))
                guard let png = render(view, dark: scheme == .dark) else { continue }
                try png.write(to: dir.appendingPathComponent("learn-\(name)-\(scheme == .dark ? "dark" : "light").png"))
            }
        }
    }
}
