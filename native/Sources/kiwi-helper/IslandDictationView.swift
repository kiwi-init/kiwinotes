import KiwiHelperCore
import SwiftUI

// Spec #1957, phase 2 (T2440): the views of the dictation in the island. Clean room (harry #1987): built from the
// description of T1968 and the videos of T1969 only. They draw what `IslandDictation.layout` says and nothing else: the
// sizes, what goes in each zone and when are all in the pure model, under `swift test`.
//
// The island is dark in both looks (black, or the glass tinted dark under the camera), so the marks are light.

/// The dictation in the island: what it shows now, the bars and the two actions. `Overlay` owns it.
final class IslandDictationViewState: ObservableObject {
    @Published var dictation = IslandDictationState()
    @Published var style: IslandDictationStyle = .default
    /// The bars change at the pace of `audio.level`, in their own object: only the waves read them, so nothing else
    /// redraws at each level.
    let bars = IslandBars()
    var onCancel: () -> Void = {}
    var onFinish: () -> Void = {}

    func layout(notch: CGSize?) -> IslandDictationLayout {
        IslandDictation.layout(dictation, style: style, notch: notch)
    }
}

enum IslandDictationColors {
    static let accent = IslandStyle.kiwi
    static let danger = OverlayStyle.danger
    static let text = Color.white.opacity(0.92)
    static let dim = Color.white.opacity(0.5)
}

/// The dictation as one of the island's activities (T2439's API): the wings, under the camera, the drop outside and the
/// ✕/✓ of the hover.
@MainActor
enum IslandDictationScene {
    static let id = "dictation"

    static func make(_ d: IslandDictationViewState, island: IslandViewState, version: Int) -> (IslandScene, IslandDictationLayout) {
        let l = d.layout(notch: island.screen.notch)
        var scene = IslandScene(id: id, size: l.size)
        // The island puts its inner margin on the outer side of each wing (spec #4418); here, only the room to the camera.
        let gap = island.screen.hasNotch ? IslandLayout.cameraGap : 0
        let notch = island.screen.hasNotch
        if !l.left.isEmpty {
            scene.left = AnyView(IslandMarks(marks: l.left, dictation: d, island: island, trailing: gap).frame(maxWidth: .infinity))
        }
        if !l.right.isEmpty {
            scene.right = AnyView(IslandMarks(marks: l.right, dictation: d, island: island, leading: gap).frame(maxWidth: .infinity))
        }
        if let below = l.below { scene.below = AnyView(IslandBelow(below: below, notch: notch)) }
        if l.controls {
            scene.hover = AnyView(
                HStack(spacing: 28) {
                    IslandButton(id: "dictation.cancel", symbol: "xmark", title: OverlayText.cancel, state: island, small: true,
                                 action: d.onCancel)
                    IslandButton(id: "dictation.finish", symbol: "checkmark", title: OverlayText.finish, state: island, small: true,
                                 fill: IslandStyle.kiwi, action: d.onFinish)
                }
                .padding(.bottom, 4)
            )
        } else if let below = l.below {
            // Outside listening the hover keeps the island as it is: the same text under the camera, no shortcuts.
            scene.hover = AnyView(IslandBelow(below: below, notch: notch))
        }
        if let drop = l.drop {
            let rest = IslandLayout.shape(island.screen, stage: .rest, activity: l.size)
            let frame = drop.frame(under: rest, screen: island.screen)
            scene.outsideFrame = frame
            scene.outside = AnyView(IslandDrop(drop: drop, dictation: d, island: island))
        }
        scene.version = version
        return (scene, l)
    }
}

/// The marks of one zone, side by side.
struct IslandMarks: View {
    let marks: [IslandDictationMark]
    @ObservedObject var dictation: IslandDictationViewState
    @ObservedObject var island: IslandViewState
    /// How many bars the waves get here (a wing is narrow).
    var bars = IslandDictation.wingBars
    /// The room on each side: toward the camera in a wing, the drop's inner margin in the drop.
    var leading: CGFloat = 0
    var trailing: CGFloat = 0

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
                view(mark)
            }
        }
        .padding(.leading, leading)
        .padding(.trailing, trailing)
        .foregroundStyle(.white)
    }

    @ViewBuilder
    private func view(_ mark: IslandDictationMark) -> some View {
        switch mark {
        case .mic(let active):
            Image(systemName: "mic.fill").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(active ? IslandDictationColors.accent : IslandDictationColors.dim)
        case .waves:
            IslandWaves(bars: dictation.bars, count: bars, reduceMotion: island.reduceMotion)
        case .dots:
            ThinkingDots(reduceMotion: island.reduceMotion, color: .white)
                .scaleEffect(0.8)
        case .done:
            Image(systemName: "checkmark.circle.fill").font(.system(size: 15)).foregroundStyle(IslandDictationColors.accent)
                .accessibilityLabel(IslandDictationText.done)
        case .error:
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 15)).foregroundStyle(IslandDictationColors.danger)
        case .dot(let active):
            IslandDot(active: active && !island.reduceMotion)
        case .words(let text, let dim):
            Text(text.isEmpty ? " " : text)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(dim ? IslandDictationColors.dim : IslandDictationColors.text)
                .lineLimit(1)
                .truncationMode(.head)
                .frame(maxWidth: .infinity, alignment: .leading)
                .animation(nil, value: text)
                .accessibilityAddTraits(.updatesFrequently)
        case .doneLabel:
            Text(IslandDictationText.done).font(.system(size: 13, weight: .semibold))
        }
    }
}

/// Under the camera, in the wide island: the live text (the last two lines) or the message.
struct IslandBelow: View {
    let below: IslandDictationBelow
    let notch: Bool

    var body: some View {
        Group {
            switch below {
            case .live(let text, let dim):
                Text(text)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(dim ? IslandDictationColors.dim : IslandDictationColors.text)
                    .lineLimit(2)
                    .truncationMode(.head)
                    .animation(nil, value: text)
                    .accessibilityAddTraits(.updatesFrequently)
            case .message(let text, let error):
                Text(text.isEmpty ? OverlayText.generic : text)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(error ? IslandDictationColors.danger : IslandDictationColors.text)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // The island's inner margin (spec #4418), from the real edge and at the height of the last line.
        .padding(.horizontal, IslandLayout.wideSide(notch: notch, bottomGap: IslandDictation.belowBottomGap))
        .padding(.top, 4)
    }
}

/// Form B: the pill that comes out of the island, just below it, black or of the same dark glass as the island. It is
/// born small, hidden behind the island, and slides down into place; with "Reduce motion" it only fades (the island's).
struct IslandDrop: View {
    let drop: IslandDictationDrop
    @ObservedObject var dictation: IslandDictationViewState
    @ObservedObject var island: IslandViewState
    @State private var out = false

    var body: some View {
        let glass = island.appearance == .glass
        // Under the shape of now: when the island opens under the pointer, the drop goes down with it, with the same spring.
        let frame = drop.frame(under: island.shape, screen: island.screen)
        ZStack {
            // The shadow is a still layer of its own: a `.shadow` on the pill would be drawn again at each frame of the
            // waves (the CPU of form B doubled with it).
            Capsule(style: .continuous).fill(.black.opacity(0.3)).blur(radius: 10).offset(y: 4)
            IslandMarks(marks: drop.marks, dictation: dictation, island: island, bars: IslandDictation.wideBars,
                        leading: IslandDictationDrop.side, trailing: IslandDictationDrop.side)
                .frame(width: drop.width, height: IslandDictationDrop.height)
                .background { if !glass { Capsule(style: .continuous).fill(.black) } }
                .modifier(IslandDropGlass(on: glass))
        }
            .frame(width: drop.width, height: IslandDictationDrop.height)
            .scaleEffect(out || island.reduceMotion ? 1 : 0.4, anchor: .top)
            .offset(y: out || island.reduceMotion ? 0 : -(IslandDictationDrop.gap + IslandDictationDrop.height))
            .opacity(out || island.reduceMotion ? 1 : 0)
            .animation(IslandStyle.anim(IslandStyle.crescer, reduceMotion: island.reduceMotion), value: drop.width)
            .frame(width: frame.width, height: frame.height)
            .offset(x: frame.minX - (IslandLayout.window.width - frame.width) / 2, y: frame.minY)
            // "Reduce motion": the island changes shape inside a fade, and the drop would slide along with it. It goes
            // straight to its place instead.
            .animation(island.reduceMotion ? nil : IslandStyle.crescer, value: frame.minY)
            .onAppear {
                guard !island.reduceMotion else { out = true; return }
                withAnimation(IslandStyle.surgir) { out = true }
            }
    }
}

/// The dark glass of the island, where it exists (macOS 26 and the glass on; otherwise the look is already the black).
private struct IslandDropGlass: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        if on, #available(macOS 26, *) {
            content.glassEffect(.regular.tint(.black.opacity(0.45)), in: Capsule(style: .continuous))
        } else {
            content
        }
    }
}

/// The levels of the dictation, for the waves alone.
final class IslandBars: ObservableObject {
    @Published var all: [Float] = Array(repeating: 0, count: 13)
}

/// The level bars of the island: the real ones (`OverlayModel.bars`), the `count` in the middle, narrower than the pill's.
struct IslandWaves: View {
    @ObservedObject var bars: IslandBars
    let count: Int
    let reduceMotion: Bool
    var height: CGFloat = 14

    var body: some View {
        let bars = IslandDictation.bars(self.bars.all, count: count)
        HStack(alignment: .center, spacing: 2.5) {
            ForEach(bars.indices, id: \.self) { i in
                Capsule(style: .continuous)
                    .fill(IslandDictationColors.accent)
                    .frame(width: 3, height: max(4, CGFloat(bars[i]) * height))
            }
        }
        .frame(height: height)
        .animation(reduceMotion ? nil : .spring(response: 0.18, dampingFraction: 0.8), value: bars)
    }
}

/// The island's green dot. In form B it breathes while the Kiwi listens; still otherwise, so nothing moves at rest.
struct IslandDot: View {
    let active: Bool
    @State private var big = false

    var body: some View {
        Circle().fill(IslandDictationColors.accent).frame(width: 8, height: 8)
            .scaleEffect(big ? 1.3 : 1)
            .animation(active ? .easeInOut(duration: 0.6).repeatForever(autoreverses: true) : .default, value: big)
            .onAppear { big = active }
            .onChange(of: active) { _, on in big = on }
    }
}

enum IslandDictationText {
    /// "Pronto", in the drop of form B.
    static var done: String { HelperLocale.text("island.dictation.done") }
}

/// Puts the dictation in the island and keeps it there while it changes: a new scene only when what it shows changed (not
/// at every level of the mic: the waves read the bars on their own).
extension Island {
    /// Where the dictation goes, decided when it starts (`Overlay.islandOn`): the island, if it is in sight on this
    /// desktop; otherwise today's pill. `onActiveSpace` is only for the probe, which fakes a full-screen desktop.
    func dictationHere(onActiveSpace injected: Bool? = nil) -> Bool {
        IslandDictation.goesToIsland(showing: isShowing, onActiveSpace: injected ?? (panelForProbe?.isOnActiveSpace ?? false))
    }
}

@MainActor
final class IslandDictationPresenter {
    private var last: IslandDictationLayout?
    private var lastPhase: OverlayPhase = .hidden
    private var version = 0

    func update(_ d: IslandDictationViewState, island: Island) {
        let phase = d.dictation.phase
        guard d.dictation.isVisible else {
            if last != nil { island.dismiss(id: IslandDictationScene.id) }
            last = nil
            lastPhase = .hidden
            return
        }
        let l = d.layout(notch: island.state.screen.notch)
        guard l != last || phase != lastPhase else { return }
        let first = last == nil
        // "Reduce motion" fades the whole shape when the version changes: only when the shape or the phase does, not
        // with each new word.
        if first || l.size != last?.size || phase != lastPhase { version += 1 }
        let (scene, _) = IslandDictationScene.make(d, island: island.state, version: version)
        island.present(scene, animation: first ? IslandStyle.surgir : IslandStyle.crescer)
        // ✓ or ✕ pressed in the hover: the controls are gone, so the panel closes without waiting for the pointer.
        if lastPhase == .listening, phase != .listening, island.stage == .open { island.closePanel() }
        last = l
        lastPhase = phase
    }
}
