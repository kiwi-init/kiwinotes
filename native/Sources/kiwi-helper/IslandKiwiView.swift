import AppKit
import KiwiHelperCore
import SwiftUI

// O Kiwi na ilha (spec #1957, fase 2, parte C, T2441). Sala limpa: a descrição do T1968 e a cena 4 do lab `lab/ilha/` do
// T1969. As duas formas (harry #2416): a conversa que cresce dentro da ilha, ou as asas com o gato saindo de baixo.

/// O que a conversa da ilha lê: o pedido de agora e o texto do campo. Quem muda é o `Island`.
@MainActor
final class IslandKiwiState: ObservableObject {
    @Published var kiwi = IslandKiwi()
    @Published var draft = ""
    @Published var form: IslandKiwiForm = .grow
    /// O campo pede o foco de novo (a forma nova do "Reduzir movimento" recria a view).
    @Published var focusTick = 0

    var onSubmit: (String) -> Void = { _ in }
    var onCancel: () -> Void = {}
    var onClose: () -> Void = {}
    var onOpenPath: (String) -> Void = { _ in }
    var onWebOn: () -> Void = {}
}

@MainActor
enum IslandKiwiScene {
    static let id = "kiwi"

    /// A altura do texto da resposta, como a view o desenha (13 pt, na largura da conversa), sem o teto.
    static func answerHeight(_ bubble: IslandKiwi.Bubble?, notch: Bool) -> CGFloat {
        guard let bubble else { return 0 }
        if bubble.progress { return IslandKiwiLayout.line }
        let text = IslandKiwiText.plain(bubble.text).replacingOccurrences(of: "**", with: "")
        let rect = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium)])
            .boundingRect(with: CGSize(width: IslandKiwiLayout.textWidth(notch: notch), height: .greatestFiniteMagnitude),
                          options: [.usesLineFragmentOrigin, .usesFontLeading])
        return rect.height.rounded(.up) + 2
    }

    static func make(_ k: IslandKiwiState, notch: Bool, reduceMotion: Bool) -> IslandScene {
        let answer = answerHeight(k.kiwi.bubble, notch: notch)
        var scene = IslandScene(id: id, size: IslandKiwiLayout.size(k.kiwi, form: k.form, answer: answer))
        let dot = IslandKiwiDot(mood: k.kiwi.mood, reduceMotion: reduceMotion)
        let progress = IslandKiwiProgress(mood: k.kiwi.mood, reduceMotion: reduceMotion)
        let label = HelperLocale.text("island.kiwi.\(k.kiwi.mood.rawValue)")
        if notch {
            scene.left = AnyView(dot.frame(maxWidth: .infinity).accessibilityLabel(label))
            scene.right = AnyView(progress.frame(maxWidth: .infinity).accessibilityHidden(true))
        } else {
            scene.left = AnyView(HStack(spacing: 8) { dot; progress }.accessibilityElement(children: .ignore).accessibilityLabel(label))
        }
        if scene.size.below > 0 {
            // A conversa desenha a foto desta cena, não o modelo vivo: na saída, a cena que sai fica como estava (o pedido e
            // a resposta), mesmo com o modelo já zerado para o próximo pedido.
            let view = AnyView(IslandKiwiConversation(model: k, kiwi: k.kiwi, answer: min(answer, IslandKiwiLayout.answerMax),
                                                     notch: notch))
            scene.below = view
            scene.keepsBelowOnHover = true
        }
        // Muda a cada estado: o "Reduzir movimento" troca a forma pela chave.
        let mood = [IslandKiwi.Mood.working: 0, .done: 4, .error: 8][k.kiwi.mood] ?? 0
        scene.version = (k.kiwi.field ? 1 : 0) + (k.kiwi.bubble == nil ? 0 : 2) + mood
        return scene
    }
}

/// O ponto do Kiwi, na asa da esquerda: respira enquanto ele trabalha.
private struct IslandKiwiDot: View {
    let mood: IslandKiwi.Mood
    let reduceMotion: Bool

    var body: some View {
        let dot = Image(systemName: "circle.fill").font(.system(size: 8)).foregroundStyle(IslandStyle.kiwi)
        if mood == .working, !reduceMotion {
            dot.symbolEffect(.pulse, options: .repeating)
        } else {
            dot
        }
    }
}

/// O andamento, na asa da direita: os pontinhos enquanto ele trabalha, o ✓ no pronto e o ! no erro.
private struct IslandKiwiProgress: View {
    let mood: IslandKiwi.Mood
    let reduceMotion: Bool

    var body: some View {
        switch mood {
        case .working:
            let dots = Image(systemName: "ellipsis").font(.system(size: 13, weight: .bold)).foregroundStyle(.white.opacity(0.85))
            if reduceMotion { dots } else { dots.symbolEffect(.variableColor.iterative, options: .repeating) }
        case .done:
            Image(systemName: "checkmark.circle.fill").font(.system(size: 14)).foregroundStyle(IslandStyle.kiwi)
        case .error:
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 14)).foregroundStyle(IslandStyle.paused)
        }
    }
}

/// A conversa da forma A, abaixo da câmera: o campo (ou o pedido enviado, com o ✕), e embaixo o pensando, o andamento ou a
/// resposta, que cresce até o teto e rola. `kiwi` é a foto da cena; do modelo, só o texto do campo e as ações.
private struct IslandKiwiConversation: View {
    @ObservedObject var model: IslandKiwiState
    let kiwi: IslandKiwi
    let answer: CGFloat
    let notch: Bool
    @FocusState private var focused: Bool

    var body: some View {
        let k = kiwi
        VStack(alignment: .leading, spacing: IslandKiwiLayout.spacing) {
            if k.field {
                field
            } else if let asked = k.asked {
                HStack(spacing: 8) {
                    Text(asked).font(.system(size: 13, weight: .semibold)).lineLimit(1).truncationMode(.tail)
                        .foregroundStyle(.white.opacity(0.92))
                    Spacer(minLength: 8)
                    close
                }
                .frame(height: IslandKiwiLayout.line)
            }
            if let b = k.bubble {
                if b.progress {
                    HStack(spacing: 7) {
                        Image(systemName: "doc.text.magnifyingglass").foregroundStyle(IslandStyle.kiwi)
                        Text(b.text).lineLimit(1)
                    }
                    .font(.system(size: 13, weight: .medium)).foregroundStyle(.white.opacity(0.78))
                    .frame(height: IslandKiwiLayout.line)
                    .transition(.blurReplace)
                } else {
                    ScrollView(.vertical) {
                        Text(Self.attributed(b.text))
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(b.error ? IslandStyle.paused : .white.opacity(b.ask ? 0.75 : 0.95))
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    .scrollIndicators(answer >= IslandKiwiLayout.answerMax ? .automatic : .never)
                    .frame(height: max(answer, IslandKiwiLayout.line))
                    .transition(.blurReplace)
                    if b.hasActions { actions(b) }
                }
            } else if !k.field {
                Text(HelperLocale.text("island.kiwi.thinking")).font(.system(size: 13, weight: .medium))
                    .foregroundStyle(.white.opacity(0.6)).frame(height: IslandKiwiLayout.line)
            }
        }
        .padding(.horizontal, IslandKiwiLayout.padding(notch: notch))
        .padding(.top, 8)
        .padding(.bottom, IslandKiwiLayout.bottom)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private var field: some View {
        let empty = model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(spacing: 8) {
            TextField(HelperLocale.text("island.kiwi.prompt"), text: $model.draft)
                .textFieldStyle(.plain)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.white)
                .focused($focused)
                .onSubmit { if !empty { model.onSubmit(model.draft) } }
                .onExitCommand { model.onCancel() }
            Button { if !empty { model.onSubmit(model.draft) } } label: {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 20))
                    .foregroundStyle(empty ? Color.white.opacity(0.25) : IslandStyle.kiwi)
            }
            .buttonStyle(.plain)
            .disabled(empty)
            .accessibilityLabel(HelperLocale.text("island.kiwi.send"))
        }
        .padding(.leading, 14).padding(.trailing, 8)
        .frame(height: IslandKiwiLayout.field)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.09)))
        .onAppear { focusSoon() }
        .onChange(of: model.focusTick) { focusSoon() }
    }

    /// As notas citadas (o clique abre a nota, como no balão do gato) e a pesquisa na web.
    private func actions(_ b: IslandKiwi.Bubble) -> some View {
        HStack(spacing: 8) {
            ForEach(b.links.prefix(3), id: \.path) { link in
                Button { model.onOpenPath(link.path) } label: {
                    Label(link.text, systemImage: "doc.text").lineLimit(1).truncationMode(.middle)
                        .padding(.horizontal, 9).frame(height: 22)
                        .background(Capsule().fill(Color.white.opacity(0.1)))
                }
                .buttonStyle(.plain)
                .frame(maxWidth: 170, alignment: .leading)
            }
            Spacer(minLength: 0)
            switch b.web {
            case .off:
                Button { model.onWebOn() } label: {
                    Label(HelperLocale.text("island.kiwi.webOn"), systemImage: "globe").lineLimit(1)
                        .padding(.horizontal, 9).frame(height: 22)
                        .background(Capsule().fill(IslandStyle.kiwi.opacity(0.22)))
                }
                .buttonStyle(.plain)
            case .on:
                Text(HelperLocale.text("island.kiwi.webTurnedOn")).lineLimit(1).foregroundStyle(.white.opacity(0.7))
            case nil:
                EmptyView()
            }
        }
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(.white.opacity(0.9))
        .frame(height: IslandKiwiLayout.actions)
    }

    private var close: some View {
        Button { model.onClose() } label: {
            Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(.white.opacity(0.6))
                .frame(width: 20, height: 20).background(Circle().fill(Color.white.opacity(0.1)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(HelperLocale.text("island.kiwi.close"))
    }

    /// O painel acabou de virar a janela de teclado: o foco vai ao campo no quadro seguinte.
    private func focusSoon() {
        DispatchQueue.main.async { focused = true }
    }

    /// O negrito, o itálico e o código do markdown; o resto, como texto.
    static func attributed(_ markdown: String) -> AttributedString {
        let plain = IslandKiwiText.plain(markdown)
        return (try? AttributedString(markdown: plain, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(plain)
    }
}
