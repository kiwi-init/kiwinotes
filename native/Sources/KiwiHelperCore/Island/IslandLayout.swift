import CoreGraphics
import Foundation

// A ilha no notch (spec #1957, fase 2, T2439). Sala limpa: escrita só a partir da descrição de comportamento do T1968
// (`evidence/T1968/descricao.md`, seções 2 a 5) e do lab `lab/ilha/` do T1969. Nenhum código de fora.
//
// Aqui fica só a geometria, pura (o `swift test` a cobre): a tela, a janela fixa e a forma de cada estado. A view pede a
// forma de agora, e o SwiftUI anima de uma para a outra.

/// A tela onde a ilha mora, nos números que o macOS dá (`NSScreen`).
public struct IslandScreen: Equatable {
    /// O retângulo da tela, nas coordenadas globais do AppKit (a origem embaixo, à esquerda).
    public var frame: CGRect
    /// O notch: a largura da tela menos as duas áreas livres da barra de menus, mais 4 pt; a altura, a margem segura de
    /// cima. Nil num Mac sem notch ou num monitor externo.
    public var notch: CGSize?
    /// A altura da barra de menus.
    public var menuBar: CGFloat

    public init(frame: CGRect, notch: CGSize?, menuBar: CGFloat) {
        self.frame = frame
        self.notch = notch
        self.menuBar = menuBar
    }

    /// Dos números do `NSScreen`: as duas áreas livres ao lado da câmera (`auxiliaryTopLeftArea`/`RightArea`), a margem
    /// segura de cima e o `visibleFrame`.
    public init(frame: CGRect, visibleFrame: CGRect, safeTop: CGFloat, leftArea: CGRect?, rightArea: CGRect?) {
        self.frame = frame
        if let l = leftArea, let r = rightArea, safeTop > 0 {
            notch = CGSize(width: frame.width - l.width - r.width + 4, height: safeTop)
            menuBar = safeTop
        } else {
            notch = nil
            let bar = frame.maxY - visibleFrame.maxY
            menuBar = bar > 0 ? bar : 24
        }
    }

    public var hasNotch: Bool { notch != nil }
}

/// Em que ponto a ilha está: o repouso, o espiar (o ponteiro em cima) e aberta.
public enum IslandStage: String, Equatable {
    case rest, peek, open
}

/// O que uma atividade (a gravação, o ditado da parte B, o Kiwi da parte C) pede da forma, com a ilha fechada e no hover.
/// As asas ficam dos lados da câmera; `below` é a altura de conteúdo abaixo da câmera, dentro da forma.
public struct IslandActivitySize: Equatable {
    public var left: CGFloat
    public var right: CGFloat
    /// A altura do conteúdo abaixo da câmera, dentro da forma (0: só as asas).
    public var below: CGFloat
    /// A largura mínima da forma quando há conteúdo abaixo (o texto ao vivo, por exemplo).
    public var belowWidth: CGFloat
    /// O que o hover mostra no lugar dos atalhos (o Pausar e o Parar da gravação, o ✕ e o ✓ do ditado): a altura abaixo da
    /// câmera e a largura. Nil: o hover abre os atalhos, como sem atividade.
    public var hover: CGSize?

    public init(left: CGFloat, right: CGFloat, below: CGFloat = 0, belowWidth: CGFloat = 0, hover: CGSize? = nil) {
        self.left = left
        self.right = right
        self.below = below
        self.belowWidth = belowWidth
        self.hover = hover
    }
}

/// O tamanho e o feitio da forma num estado. A forma é centrada na câmera; `offsetX` a tira do centro (a asa de um lado
/// só). `drop`: a pílula do Mac sem notch flutua abaixo da borda.
public struct IslandShape: Equatable {
    public var width: CGFloat
    public var height: CGFloat
    /// Os ombros côncavos de cima (só com notch): abrem a forma para a borda da tela.
    public var shoulder: CGFloat
    /// Os cantos de baixo.
    public var corner: CGFloat
    /// Os cantos de cima convexos (só a pílula solta, sem notch).
    public var topCorner: CGFloat
    public var offsetX: CGFloat
    public var drop: CGFloat
    public var shadow: Bool
    /// Larga: o painel aberto ou o conteúdo abaixo da câmera.
    public var wide: Bool
    /// À vista. Em repouso e sem nada acontecendo, a forma não aparece (harry #3068): o notch fica como o do sistema, e ela
    /// só guarda o lugar do hover (o notch, ou a faixa do alto sem notch).
    public var visible: Bool

    public init(width: CGFloat, height: CGFloat, shoulder: CGFloat, corner: CGFloat, topCorner: CGFloat,
                offsetX: CGFloat = 0, drop: CGFloat = 0, shadow: Bool = false, wide: Bool = false, visible: Bool = true) {
        self.width = width
        self.height = height
        self.shoulder = shoulder
        self.corner = corner
        self.topCorner = topCorner
        self.offsetX = offsetX
        self.drop = drop
        self.shadow = shadow
        self.wide = wide
        self.visible = visible
    }
}

public enum IslandLayout {
    /// A janela tem tamanho fixo (T1968, seção 5): a ilha aberta, a sombra e o lugar de baixo, fora da forma, para a gota
    /// do ditado e o gato. Só a forma anima dentro dela.
    public static let window = CGSize(width: 760, height: 320)
    /// A forma passa 4 pt da borda de cima, para não sobrar uma linha clara entre ela e o alto da tela.
    public static let spill: CGFloat = 4
    /// O espiar: o repouso cresce 8 pt na largura e na altura.
    public static let peek: CGFloat = 8
    /// A asa só do ponto, à direita do notch (o ditado na forma da gota; em repouso, nada aparece).
    public static let dotWing: CGFloat = 26
    /// A pílula do Mac sem notch: o tamanho da faixa do hover em repouso, e o do espiar.
    public static let pill = CGSize(width: 44, height: 22)
    /// A altura da pílula com uma atividade, no Mac sem notch.
    public static let pillActive: CGFloat = 30
    /// Quanto a pílula desce da borda de cima, no Mac sem notch.
    public static let pillDrop: CGFloat = 6
    /// A ilha aberta, com os atalhos: a largura, e a altura abaixo da câmera.
    public static let open = CGSize(width: 600, height: 150)
    /// A margem mínima entre a ilha e os lados da tela.
    public static let screenMargin: CGFloat = 30

    /// A janela, centrada no alto da tela e passando 4 pt da borda de cima (coordenadas globais do AppKit).
    public static func windowFrame(on screen: IslandScreen) -> CGRect {
        CGRect(x: (screen.frame.midX - window.width / 2).rounded(),
               y: screen.frame.maxY + spill - window.height,
               width: window.width, height: window.height)
    }

    /// A forma de agora.
    public static func shape(_ screen: IslandScreen, stage: IslandStage, activity: IslandActivitySize?) -> IslandShape {
        let notch = screen.notch
        let gap = notch?.width ?? 0
        let base = notch?.height ?? pill.height
        let pulse: CGFloat = stage == .rest ? 0 : peek
        let maxWidth = min(window.width, screen.frame.width - 2 * screenMargin)
        var width: CGFloat
        var height: CGFloat
        var offset: CGFloat = 0
        var wide = false
        // Em repouso, sem atividade, nada aparece: a forma guarda o tamanho do notch (ou da pílula), invisível.
        let visible = activity != nil || stage != .rest

        if let a = activity {
            let activeBase = notch?.height ?? pillActive
            if stage == .open, let hover = a.hover {
                // O hover de uma atividade mostra os controles dela, não os atalhos.
                width = max(gap + 2 * max(a.left, a.right), hover.width)
                // Sem notch, as asas ficam na faixa de cima da pílula, e os controles abaixo dela.
                height = activeBase + hover.height
                wide = true
            } else if stage == .open {
                (width, height, wide) = (open.width, (notch?.height ?? 0) + open.height, true)
            } else if a.below > 0 {
                width = max(gap + 2 * max(a.left, a.right), a.belowWidth) + pulse
                height = activeBase + a.below + pulse
                wide = true
            } else {
                // As asas dos lados da câmera; de um lado só, a forma sai do centro e a câmera continua no meio dela.
                width = gap + a.left + a.right + pulse
                height = activeBase + pulse
                if notch != nil { offset = (a.right - a.left) / 2 }
            }
        } else if stage == .open {
            (width, height, wide) = (open.width, (notch?.height ?? 0) + open.height, true)
        } else if notch != nil {
            // Com notch, o próprio notch; no espiar, ele cresce igual para os dois lados.
            width = gap + pulse
            height = base + pulse
        } else {
            width = pill.width + pulse
            height = pill.height + pulse
        }
        width = min(width, maxWidth)

        let shadow = stage != .rest || wide
        if notch != nil {
            return IslandShape(width: width, height: height, shoulder: wide ? 19 : 6, corner: wide ? 24 : 14, topCorner: 0,
                               offsetX: offset, drop: 0, shadow: shadow, wide: wide, visible: visible)
        }
        let radius = wide ? 24 : height / 2
        return IslandShape(width: width, height: height, shoulder: 0, corner: radius, topCorner: radius,
                           offsetX: 0, drop: pillDrop, shadow: shadow, wide: wide, visible: visible)
    }

    /// O retângulo da forma dentro da janela, com a origem em cima, à esquerda (o do SwiftUI). A forma passa 4 pt da borda
    /// de cima com o notch; a pílula solta desce `drop` abaixo da borda da tela.
    public static func shapeRect(_ shape: IslandShape, screen: IslandScreen) -> CGRect {
        let x = (window.width - shape.width) / 2 + shape.offsetX
        if screen.hasNotch {
            return CGRect(x: x, y: 0, width: shape.width, height: shape.height + spill)
        }
        return CGRect(x: x, y: spill + shape.drop, width: shape.width, height: shape.height)
    }

    /// A forma na tela, nas coordenadas globais do AppKit, para o hover e o clique.
    public static func shapeOnScreen(_ shape: IslandShape, screen: IslandScreen) -> CGRect {
        let window = windowFrame(on: screen)
        let r = shapeRect(shape, screen: screen)
        return CGRect(x: window.minX + r.minX, y: window.maxY - r.maxY, width: r.width, height: r.height)
    }

    /// O ponteiro está na forma? Só ela pega o hover e o clique; o resto da janela deixa passar para o que está atrás (a
    /// barra de menus, o app da frente). `extra`: a forma de baixo (a gota, o gato), quando há.
    public static func hits(_ point: CGPoint, shape: IslandShape, screen: IslandScreen, extra: CGRect? = nil) -> Bool {
        var r = shapeOnScreen(shape, screen: screen)
        // Invisível em repouso, sem notch: a faixa do alto, do tamanho da pílula, desde a borda de cima da tela.
        if !shape.visible { r = CGRect(x: r.minX, y: r.minY, width: r.width, height: screen.frame.maxY + spill - r.minY) }
        // O alto da tela conta: o ponteiro encostado na borda de cima está na ilha (a forma passa 4 pt dela).
        r = r.intersection(screen.frame.insetBy(dx: 0, dy: -spill))
        if r.contains(point) { return true }
        if let extra {
            let window = windowFrame(on: screen)
            let e = CGRect(x: window.minX + extra.minX, y: window.maxY - extra.maxY, width: extra.width, height: extra.height)
            if e.contains(point) { return true }
        }
        return false
    }

    /// Onde a câmera fica, dentro da forma (de `left` a `left + width`): o conteúdo nunca vai ali.
    public static func camera(_ shape: IslandShape, screen: IslandScreen) -> (left: CGFloat, width: CGFloat) {
        guard let n = screen.notch else { return (shape.width / 2, 0) }
        return (shape.width / 2 - shape.offsetX - n.width / 2, n.width)
    }

    /// A tela da ilha (T1968, seção 5): a escolhida, se ainda estiver ligada; senão a principal, depois a do próprio Mac
    /// (a que tem notch) e, por fim, a primeira. Os índices são os da lista do `NSScreen.screens`.
    public static func pickScreen(_ screens: [IslandScreen], chosen: Int?, main: Int?) -> Int? {
        if let chosen, screens.indices.contains(chosen) { return chosen }
        if let main, screens.indices.contains(main) { return main }
        if let builtIn = screens.firstIndex(where: \.hasNotch) { return builtIn }
        return screens.isEmpty ? nil : 0
    }
}
