import KiwiHelperCore
import SwiftUI

// Spec #1957, phase 2 (T2440): the views of the dictation in the island. Clean room (harry #1987): built from the
// description of T1968 and the videos of T1969 only. They draw what `IslandDictation.layout` says and nothing else: the
// sizes, what goes in each zone and when are all in the pure model, under `swift test`.
//
// The island is dark in both looks (black, or the glass tinted dark under the camera), so the marks are light.

/// The dictation's view state: what the island shows now, the bars and the two actions. `Overlay` owns it.
final class IslandDictationViewState: ObservableObject {
    @Published var dictation = IslandDictationState()
    @Published var style: IslandDictationStyle = .default
    @Published var bars: [Float] = Array(repeating: 0, count: 13)
    var onCancel: () -> Void = {}
    var onFinish: () -> Void = {}

    func layout(notch: CGSize?) -> IslandDictationLayout {
        IslandDictation.layout(dictation, style: style, notch: notch)
    }
}

enum IslandDictationStyleSheet {
    static let accent = OverlayStyle.accent
    static let danger = OverlayStyle.danger
    static let text = Color.white.opacity(0.92)
    static let dim = Color.white.opacity(0.5)
    /// "Reduce motion": no springs, no growing; each thing fades in its place (T1968 §3).
    static let reducedFade = Animation.easeInOut(duration: 0.15)
}

/// The marks of one zone, side by side.
struct IslandMarks: View {
    let marks: [IslandDictationMark]
    @ObservedObject var state: IslandDictationViewState
    /// How many bars the waves get here (a wing is narrow).
    var bars = IslandDictation.wingBars
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
                view(mark).transition(reduceMotion ? .opacity : AnyTransition(.blurReplace))
            }
        }
        .foregroundStyle(.white)
    }

    @ViewBuilder
    private func view(_ mark: IslandDictationMark) -> some View {
        switch mark {
        case .mic(let active):
            Image(systemName: "mic.fill").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(active ? IslandDictationStyleSheet.accent : IslandDictationStyleSheet.dim)
        case .waves:
            IslandWaves(bars: IslandDictation.bars(state.bars, count: bars), reduceMotion: reduceMotion)
        case .dots:
            ThinkingDots(reduceMotion: reduceMotion, color: .white)
        case .done:
            Image(systemName: "checkmark.circle.fill").font(.system(size: 15)).foregroundStyle(IslandDictationStyleSheet.accent)
        case .error:
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 15)).foregroundStyle(IslandDictationStyleSheet.danger)
        case .dot(let active):
            IslandDot(active: active && !reduceMotion)
        case .cancel:
            RoundButton(symbol: "xmark", fill: OverlayStyle.cancelFill, mark: .white, label: OverlayText.cancel, action: state.onCancel)
        case .finish:
            RoundButton(symbol: "checkmark", fill: IslandDictationStyleSheet.accent, mark: OverlayStyle.finishMark,
                        label: OverlayText.finish, action: state.onFinish)
        case .words(let text, let dim):
            Text(text.isEmpty ? " " : text)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(dim ? IslandDictationStyleSheet.dim : IslandDictationStyleSheet.text)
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

    var body: some View {
        Group {
            switch below {
            case .live(let text, let dim):
                Text(text)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(dim ? IslandDictationStyleSheet.dim : IslandDictationStyleSheet.text)
                    .lineLimit(2)
                    .truncationMode(.head)
                    .animation(nil, value: text)
                    .accessibilityAddTraits(.updatesFrequently)
            case .message(let text, let error):
                Text(text.isEmpty ? OverlayText.generic : text)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(error ? IslandDictationStyleSheet.danger : IslandDictationStyleSheet.text)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 26)
        .padding(.bottom, 8)
    }
}

/// Form B: the pill that comes out of the island, just below it. In the glass look, it is the same glass as the
/// island, so the two melt together while they are close (the island's `GlassEffectContainer`).
struct IslandDrop: View {
    let drop: IslandDictationDrop
    @ObservedObject var state: IslandDictationViewState
    let glass: Bool

    var body: some View {
        IslandMarks(marks: drop.marks, state: state, bars: IslandDictation.wideBars)
            .padding(.horizontal, 12)
            .frame(width: drop.width, height: IslandDictationDrop.height)
            .background { if !glass { Capsule(style: .continuous).fill(.black) } }
            .modifier(IslandGlass(on: glass, shape: Capsule(style: .continuous)))
            .shadow(color: .black.opacity(0.3), radius: 10, y: 4)
            .environment(\.colorScheme, .dark)
    }
}

/// The glass of the island's dark look, only where it exists (macOS 26 and the glass on).
private struct IslandGlass<S: Shape>: ViewModifier {
    let on: Bool
    let shape: S

    func body(content: Content) -> some View {
        if on, #available(macOS 26, *) {
            content.glassEffect(.regular.tint(.black.opacity(0.45)), in: shape)
        } else {
            content
        }
    }
}

/// The drop coming out of the island: it starts small, hidden behind it, and slides down into place. With "Reduce
/// motion", it only fades.
struct IslandDropTransition: ViewModifier {
    let offset: CGFloat
    let scale: CGFloat

    func body(content: Content) -> some View {
        content.scaleEffect(scale, anchor: .top).offset(y: offset).opacity(scale < 1 ? 0 : 1)
    }

    static func transition(islandHeight: CGFloat, reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .modifier(
            active: IslandDropTransition(offset: -(islandHeight + IslandDictationDrop.gap + IslandDictationDrop.height), scale: 0.4),
            identity: IslandDropTransition(offset: 0, scale: 1)
        )
    }
}

/// The level bars of the island: the real ones (`OverlayModel.bars`), narrower than the pill's.
struct IslandWaves: View {
    let bars: [Float]
    let reduceMotion: Bool
    var height: CGFloat = 14

    var body: some View {
        HStack(alignment: .center, spacing: 2.5) {
            ForEach(bars.indices, id: \.self) { i in
                Capsule(style: .continuous)
                    .fill(IslandDictationStyleSheet.accent)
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
        Circle().fill(IslandDictationStyleSheet.accent).frame(width: 8, height: 8)
            .scaleEffect(active && big ? 1.25 : 1)
            .animation(active ? .easeInOut(duration: 0.6).repeatForever(autoreverses: true) : .default, value: big)
            .onAppear { big = active }
            .onChange(of: active) { _, on in big = on }
    }
}

enum IslandDictationText {
    /// "Pronto", in the drop of form B.
    static var done: String { HelperLocale.text("island.dictation.done") }
}
