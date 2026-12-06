import AppKit
import KiwiHelperCore
import SwiftUI

// A ilha desenhada (spec #1957, fase 2, T2439). Sala limpa: só a descrição do T1968 e o lab `lab/ilha/` do T1969. A forma,
// preta ou com o vidro abaixo da câmera, e o conteúdo de cada estado. Só a forma anima, dentro de uma janela de tamanho
// fixo, centrada (T1968, seção 5).

/// O que a view lê. Quem muda é o `Island`, sempre dentro de um `withAnimation` com a mola do momento.
@MainActor
final class IslandViewState: ObservableObject {
    @Published var screen = IslandScreen(frame: .zero, notch: nil, menuBar: 24)
    @Published var shape = IslandLayout.shape(IslandScreen(frame: .zero, notch: nil, menuBar: 24), stage: .rest, activity: nil)
    @Published var stage: IslandStage = .rest
    @Published var contentShown = false
    @Published var appearance: IslandAppearance = .black
    @Published var reduceMotion = false
    /// A atividade do topo (a gravação, o ditado, o Kiwi), com o conteúdo dela.
    @Published var scene: IslandScene?
    @Published var date = ""
    @Published var battery: IslandBattery?
    /// Uma gravação em curso: os atalhos de gravar ficam apagados.
    @Published var recording = false
    /// O botão apertado agora: encolhe; solto, volta com quique.
    @Published var pressed: String?

    var onShapeTap: () -> Void = {}
    var onShortcut: (IslandShortcut) -> Void = { _ in }
    var onPress: (String?) -> Void = { _ in }

    /// A chave do estado, para o "Reduzir movimento": a forma nova aparece por cima da antiga, num esmaecer.
    var key: String { "\(stage)-\(contentShown)-\(scene?.id ?? "-")-\(scene?.version ?? 0)-\(shape.width)-\(shape.height)" }
}

/// Uma atividade na ilha (a API das partes B e C, spec #1957): o tamanho que ela pede e o conteúdo de cada lugar. Quem a
/// põe chama `Island.present(_:)` de novo a cada mudança de tamanho; o conteúdo pode ser uma view com o estado próprio.
struct IslandScene {
    /// Uma por id: apresentar de novo com o mesmo id troca a de antes, no mesmo lugar da pilha.
    let id: String
    var size: IslandActivitySize
    /// A asa da esquerda e a da direita da câmera (sem notch, as duas dividem a pílula).
    var left: AnyView?
    var right: AnyView?
    /// Abaixo da câmera, dentro da forma (`size.below` de altura).
    var below: AnyView?
    /// Fora da forma, logo abaixo dela (a gota do ditado, o gato): `outsideFrame` diz onde, na janela (origem em cima, à
    /// esquerda), e também pega o hover e o clique.
    var outside: AnyView?
    var outsideFrame: CGRect?
    /// No hover, no lugar dos atalhos (`size.hover`): o Pausar e o Parar, o ✕ e o ✓.
    var hover: AnyView?
    /// O hover não troca o conteúdo de baixo (a conversa com o Kiwi, o campo com o foco): ele fica, e a forma só pulsa.
    var keepsBelowOnHover = false
    /// Mude para a view redesenhar quando só o conteúdo mudou (o "Reduzir movimento" troca pela chave).
    var version = 0
}

enum IslandStyle {
    /// O verde do Kiwi (o `--accent` escuro do app).
    static let kiwi = Color(red: 0x8C / 255, green: 0xC4 / 255, blue: 0x6A / 255)
    static let recording = Color(red: 1, green: 0.27, blue: 0.23)
    static let paused = Color.orange

    // As molas, em duração e quique (as do spec #1942, pela descrição do T1968, seção 3).
    static let surgir = Animation.spring(duration: 0.55, bounce: 0.32)
    static let crescer = Animation.spring(duration: 0.45, bounce: 0.22)
    static let fechar = Animation.spring(duration: 0.42, bounce: 0.08)
    static let apertar = Animation.spring(duration: 0.22, bounce: 0)
    static let soltar = Animation.spring(duration: 0.5, bounce: 0.45)
    static let content = Animation.smooth(duration: 0.18)
    static let contentOut = Animation.smooth(duration: 0.12)
    /// O "Reduzir movimento": tudo vira um esmaecer de 0,15 s.
    static let fade = Animation.easeInOut(duration: 0.15)

    static func anim(_ a: Animation, reduceMotion: Bool) -> Animation { reduceMotion ? fade : a }
}

/// A silhueta: dois ombros côncavos em cima (ou dois cantos convexos, na pílula solta) e dois cantos convexos embaixo. Os
/// raios animam junto com o tamanho.
struct IslandOutline: Shape {
    var shoulder: CGFloat
    var corner: CGFloat
    var topCorner: CGFloat

    init(_ s: IslandShape) {
        shoulder = s.shoulder
        corner = s.corner
        topCorner = s.topCorner
    }

    var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, CGFloat> {
        get { AnimatablePair(AnimatablePair(shoulder, corner), topCorner) }
        set { shoulder = newValue.first.first; corner = newValue.first.second; topCorner = newValue.second }
    }

    func path(in r: CGRect) -> Path {
        let o = max(0, min(shoulder, r.width / 4, r.height / 2))
        let l = r.minX + o, d = r.maxX - o
        let c = max(0, min(corner, (d - l) / 2, r.height / 2))
        let t = o > 0 ? 0 : max(0, min(topCorner, (d - l) / 2, r.height - c))
        var p = Path()
        if o > 0 {
            // O ombro da esquerda: da borda de cima, curva para dentro até a lateral.
            p.move(to: CGPoint(x: r.minX, y: r.minY))
            p.addQuadCurve(to: CGPoint(x: l, y: r.minY + o), control: CGPoint(x: l, y: r.minY))
        } else {
            p.move(to: CGPoint(x: l + t, y: r.minY))
            p.addArc(tangent1End: CGPoint(x: l, y: r.minY), tangent2End: CGPoint(x: l, y: r.minY + t), radius: t)
        }
        p.addLine(to: CGPoint(x: l, y: r.maxY - c))
        p.addArc(tangent1End: CGPoint(x: l, y: r.maxY), tangent2End: CGPoint(x: l + c, y: r.maxY), radius: c)
        p.addLine(to: CGPoint(x: d - c, y: r.maxY))
        p.addArc(tangent1End: CGPoint(x: d, y: r.maxY), tangent2End: CGPoint(x: d, y: r.maxY - c), radius: c)
        if o > 0 {
            p.addLine(to: CGPoint(x: d, y: r.minY + o))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: d, y: r.minY))
        } else {
            p.addLine(to: CGPoint(x: d, y: r.minY + t))
            p.addArc(tangent1End: CGPoint(x: d, y: r.minY), tangent2End: CGPoint(x: d - t, y: r.minY), radius: t)
        }
        p.closeSubpath()
        return p
    }
}

struct IslandView: View {
    @ObservedObject var state: IslandViewState

    var body: some View {
        ZStack(alignment: .top) {
            // Fora da forma, atrás dela: a gota e o gato nascem escondidos pela ilha e descem.
            if let scene = state.scene, let outside = scene.outside {
                outside.transition(.opacity)
            }
            if state.reduceMotion {
                // Sem molas nem crescer: a forma nova aparece por cima da antiga, num esmaecer.
                body(state.shape).id(state.key).transition(.opacity)
            } else {
                body(state.shape)
            }
        }
        .frame(width: IslandLayout.window.width, height: IslandLayout.window.height, alignment: .top)
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(HelperLocale.text("island.a11y"))
    }

    @ViewBuilder
    private func body(_ s: IslandShape) -> some View {
        let outline = IslandOutline(s)
        let rect = IslandLayout.shapeRect(s, screen: state.screen)
        background(s, outline)
            .frame(width: rect.width, height: rect.height)
            .overlay(alignment: .top) {
                IslandContent(state: state, shape: s)
                    .padding(.top, state.screen.hasNotch ? IslandLayout.spill : 0)
                    .frame(width: rect.width, height: rect.height, alignment: .top)
                    .clipShape(outline)
            }
            .contentShape(outline)
            .onTapGesture { state.onShapeTap() }
            .shadow(color: .black.opacity(s.shadow ? 0.38 : 0), radius: s.shadow ? 14 : 0, y: s.shadow ? 6 : 0)
            // Em repouso, sem nada acontecendo, nada à vista (harry #3068): o hover no notch a faz aparecer.
            .opacity(s.visible ? 1 : 0)
            .offset(x: rect.minX - (IslandLayout.window.width - rect.width) / 2, y: rect.minY)
    }

    @ViewBuilder
    private func background(_ s: IslandShape, _ outline: IslandOutline) -> some View {
        if state.appearance == .glass, #available(macOS 26, *) {
            let top = state.screen.notch.map { $0.height + IslandLayout.spill } ?? 0
            Color.clear
                .glassEffect(.regular.tint(.black.opacity(0.28)), in: outline)
                .overlay(alignment: .top) {
                    // Junto da câmera, preto: a forma encosta no notch e não pode mostrar o fundo ali.
                    if top > 0 {
                        LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: top / (top + 10)),
                                               .init(color: .black.opacity(0), location: 1)], startPoint: .top, endPoint: .bottom)
                            .frame(height: top + 10)
                    }
                }
                .clipShape(outline)
        } else {
            outline.fill(.black)
        }
    }
}

/// O que vai dentro da forma, por zona: a faixa da câmera (as asas dos dois lados) e, embaixo, o conteúdo aberto.
private struct IslandContent: View {
    @ObservedObject var state: IslandViewState
    let shape: IslandShape

    var body: some View {
        let camera = IslandLayout.camera(shape, screen: state.screen)
        let strip = state.screen.notch?.height ?? min(shape.height, IslandLayout.pillActive)
        // A margem interna do lado de fora das asas (spec #4418): da borda de verdade, na altura do conteúdo.
        let side = IslandLayout.stripSide(shape, screen: state.screen)
        VStack(spacing: 0) {
            Group {
                if !state.screen.hasNotch, !twoZones {
                    // A pílula solta não tem câmera no meio: a faixa é uma zona só.
                    HStack(spacing: 8) {
                        wing(left: true)
                        wing(left: false)
                    }
                    .padding(.horizontal, side)
                    .frame(maxWidth: .infinity)
                } else {
                    // Cada zona tem a sua largura mesmo vazia: senão a faixa encolhe e o que sobra sai do lugar.
                    HStack(spacing: 0) {
                        Color.clear.frame(width: max(0, camera.left)).overlay { wing(left: true).padding(.leading, side) }
                        Color.clear.frame(width: camera.width)
                        Color.clear.frame(width: max(0, shape.width - camera.left - camera.width))
                            .overlay { wing(left: false).padding(.trailing, side) }
                    }
                }
            }
            .frame(height: strip)
            bottom.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundStyle(.white)
    }

    private var open: Bool { state.stage == .open && state.contentShown }

    /// Sem notch, a ilha aberta (a data e a bateria) usa os dois lados da faixa.
    private var twoZones: Bool { state.scene == nil && open }

    // MARK: A faixa da câmera

    @ViewBuilder
    private func wing(left: Bool) -> some View {
        if let scene = state.scene {
            Group {
                if left { scene.left } else { scene.right }
            }
            .transition(.blurReplace)
        } else if open {
            Group {
                if left {
                    Text(state.date).font(.system(size: 12, weight: .semibold))
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else if let b = state.battery {
                    HStack(spacing: 5) {
                        Text("\(b.percent)%").font(.system(size: 12, weight: .semibold)).monospacedDigit()
                        Image(systemName: b.symbol).font(.system(size: 14))
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(HelperLocale.text("island.battery", b.percent))
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .transition(.blurReplace)
        }
        // Em repouso não há ponto (harry #3068): ele só vem com uma atividade (a gravação, o ditado, o Kiwi), na cena dela.
    }

    // MARK: Embaixo

    @ViewBuilder
    private var bottom: some View {
        if let scene = state.scene {
            if scene.keepsBelowOnHover, let below = scene.below {
                below.transition(.blurReplace)
            } else if open, let hover = scene.hover {
                hover.transition(.blurReplace)
            } else if open {
                shortcuts.transition(.blurReplace)
            } else if let below = scene.below {
                below.transition(.blurReplace)
            }
        } else if open {
            shortcuts.transition(.blurReplace)
        }
    }

    private var shortcuts: some View {
        HStack(spacing: 34) {
            ForEach(IslandShortcut.allCases, id: \.self) { s in
                IslandButton(id: s.rawValue, symbol: s.symbol, title: s.title, state: state,
                             tint: s == .kiwi ? IslandStyle.kiwi : nil, enabled: s.available(recording: state.recording)) {
                    state.onShortcut(s)
                }
            }
        }
    }
}

/// Um botão redondo de vidro (sem o vidro, um círculo claro), com o nome curto embaixo. Apertado, encolhe; solto, volta com
/// quique. A ação vai no soltar dentro dele, como um botão.
struct IslandButton: View {
    let id: String
    let symbol: String
    let title: String
    @ObservedObject var state: IslandViewState
    var small = false
    var tint: Color?
    var fill: Color?
    var enabled = true
    let action: () -> Void

    var body: some View {
        let side: CGFloat = small ? 34 : 46
        let pressed = state.pressed == id
        VStack(spacing: small ? 4 : 7) {
            Image(systemName: symbol)
                .font(.system(size: small ? 13 : 17, weight: .semibold))
                .foregroundStyle(tint ?? .white)
                .frame(width: side, height: side)
                .modifier(IslandButtonGlass(fill: fill))
                .scaleEffect(pressed ? 0.86 : 1)
                .brightness(pressed ? 0.12 : 0)
            Text(title).font(.system(size: small ? 10 : 11, weight: .medium)).foregroundStyle(.white.opacity(0.72))
                .fixedSize()
        }
        .opacity(enabled ? 1 : 0.35)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in if enabled, state.pressed != id { state.onPress(id) } }
                .onEnded { value in
                    state.onPress(nil)
                    guard enabled, abs(value.translation.width) < side, abs(value.translation.height) < side else { return }
                    action()
                }
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { if enabled { action() } }
    }
}

private struct IslandButtonGlass: ViewModifier {
    @ObservedObject var glass = KiwiGlass.shared
    let fill: Color?

    func body(content: Content) -> some View {
        if glass.on, #available(macOS 26, *) {
            content.glassEffect(fill.map { Glass.regular.tint($0.opacity(0.8)).interactive() } ?? .regular.interactive(), in: Circle())
        } else {
            content.background(Circle().fill(fill?.opacity(0.85) ?? Color.white.opacity(0.14)))
        }
    }
}

/// A gravação na ilha: o ponto e o tempo nas asas e, no hover, o Pausar (o mic da pessoa) e o Parar.
@MainActor
enum IslandRecordingScene {
    static let id = "recording"

    static func make(_ r: IslandRecording, now: TimeInterval, notch: Bool, state: IslandViewState,
                     onPause: @escaping () -> Void, onStop: @escaping () -> Void) -> IslandScene {
        let saved = !r.isRecording
        let started = Date().addingTimeInterval(-Double(r.elapsed(now: now)))
        let dot = Group {
            if saved {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 14)).foregroundStyle(IslandStyle.kiwi)
            } else {
                Circle().fill(r.minePaused && r.kind == .meeting ? IslandStyle.paused : IslandStyle.recording).frame(width: 9, height: 9)
            }
        }
        // O tempo anda sozinho no `Text(_:style: .timer)`: nenhum relógio nosso, e só enquanto grava.
        let time = Group {
            if saved {
                Text(HelperLocale.text("island.saved"))
            } else {
                Text(started, style: .timer)
            }
        }
        .font(.system(size: 12, weight: .semibold)).monospacedDigit()
        let label = HelperLocale.text(r.kind == .meeting ? "island.recording.meeting" : "island.recording.macAudio",
                                      IslandRecording.clock(r.elapsed(now: now)))
        var scene = IslandScene(id: id, size: r.size)
        if notch {
            scene.left = AnyView(dot.frame(maxWidth: .infinity).accessibilityLabel(label))
            scene.right = AnyView(time.frame(maxWidth: .infinity).accessibilityHidden(true))
        } else {
            scene.left = AnyView(HStack(spacing: 8) { dot; time }.accessibilityElement(children: .ignore).accessibilityLabel(label))
        }
        if r.isRecording {
            scene.hover = AnyView(
                HStack(spacing: 28) {
                    if r.canPauseMine {
                        IslandButton(id: "pause", symbol: r.minePaused ? "mic.fill" : "mic.slash.fill",
                                     title: HelperLocale.text(r.minePaused ? "meeting.resumeMine" : "meeting.pauseMine"),
                                     state: state, small: true, action: onPause)
                    }
                    IslandButton(id: "stop", symbol: "stop.fill", title: HelperLocale.text("meeting.stop"), state: state,
                                 small: true, fill: IslandStyle.recording, action: onStop)
                }
                .padding(.bottom, 4)
            )
        }
        scene.version = (r.isRecording ? 1 : 2) + (r.minePaused ? 10 : 0)
        return scene
    }
}
