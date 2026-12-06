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
    /// A asa só do ponto (8 pt), à direita do notch (o ditado na forma da gota; em repouso, nada aparece).
    public static var dotWing: CGFloat { wing(8) }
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
    /// Os ombros côncavos e os cantos de baixo da forma com notch: a estreita (as asas) e a larga (aberta, ou com conteúdo
    /// embaixo). A larga, sem notch, arredonda os quatro cantos com `cornerWide`.
    public static let shoulderNarrow: CGFloat = 6
    public static let shoulderWide: CGFloat = 19
    public static let cornerNarrow: CGFloat = 14
    public static let cornerWide: CGFloat = 24

    // MARK: A margem interna (spec #4418, harry #4409)

    /// A margem interna, uma só: o texto, os ícones e os botões ficam pelo menos isso longe da borda da forma, medida na
    /// mesma altura. No ombro e nos cantos redondos a borda entra, e o conteúdo entra junto.
    public static let inset: CGFloat = 16
    /// A altura de uma linha de conteúdo na faixa da câmera, para a conta do canto: o maior ícone das asas (15 pt), com folga.
    public static let glyph: CGFloat = 16
    /// O espaço entre o que vai numa asa e a câmera.
    public static let cameraGap: CGFloat = 8

    /// Quanto a borda da forma entra, a partir do lado do retângulo dela (`width` × `height`, o `shapeRect`), na altura `y`
    /// (de cima). A mesma conta do contorno da view: o ombro côncavo de cima (ou o canto convexo da pílula), a lateral reta
    /// e o canto de baixo.
    public static func edge(_ s: IslandShape, width: CGFloat, height: CGFloat, y: CGFloat) -> CGFloat {
        let o = max(0, min(s.shoulder, width / 4, height / 2))
        let c = max(0, min(s.corner, (width - 2 * o) / 2, height / 2))
        let t = o > 0 ? 0 : max(0, min(s.topCorner, (width - 2 * o) / 2, height - c))
        let y = min(max(y, 0), height)
        if y > height - c {
            let dy = y - (height - c)
            return o + c - (c * c - dy * dy).squareRoot()
        }
        if o > 0, y < o {
            // A curva do ombro vai de (0, 0) a (o, o), com o controle em (o, 0): y = o·u², x = o·(2u − u²).
            let u = (y / o).squareRoot()
            return o * (2 * u - u * u)
        }
        if t > 0, y < t {
            let dy = t - y
            return t - (t * t - dy * dy).squareRoot()
        }
        return o
    }

    /// A margem dos lados para um conteúdo entre `top` e `bottom` (de cima, no `shapeRect`): onde a borda entra mais nessa
    /// faixa, mais `inset`. A borda só entra mais nas pontas (o ombro ou o canto de cima, o canto de baixo), então bastam
    /// as duas.
    public static func side(_ s: IslandShape, screen: IslandScreen, top: CGFloat, bottom: CGFloat) -> CGFloat {
        let r = shapeRect(s, screen: screen)
        let e = max(edge(s, width: r.width, height: r.height, y: top), edge(s, width: r.width, height: r.height, y: bottom))
        return (e + inset).rounded(.up)
    }

    /// A faixa da câmera, de cima no `shapeRect`: o conteúdo das asas vai centrado nela, com `glyph` de altura.
    public static func stripBand(_ s: IslandShape, screen: IslandScreen) -> (top: CGFloat, bottom: CGFloat) {
        let strip = screen.notch?.height ?? min(s.height, pillActive)
        let mid = (screen.hasNotch ? spill : 0) + strip / 2
        return (mid - glyph / 2, mid + glyph / 2)
    }

    /// A margem dos lados na faixa da câmera (as asas, a data e a bateria).
    public static func stripSide(_ s: IslandShape, screen: IslandScreen) -> CGFloat {
        let band = stripBand(s, screen: screen)
        return side(s, screen: screen, top: band.top, bottom: band.bottom)
    }

    /// A margem dos lados do conteúdo abaixo da câmera, na forma larga (a conversa do Kiwi, o texto ao vivo), com o fundo
    /// do conteúdo `bottomGap` acima do fundo da forma. Não depende da altura: o canto de baixo é sempre o mesmo.
    public static func wideSide(notch: Bool, bottomGap: CGFloat) -> CGFloat {
        let h: CGFloat = 200
        let s = IslandShape(width: open.width, height: h, shoulder: notch ? shoulderWide : 0, corner: cornerWide,
                            topCorner: notch ? 0 : cornerWide)
        let top = notch ? shoulderWide : cornerWide
        let e = max(edge(s, width: s.width, height: h, y: top), edge(s, width: s.width, height: h, y: h - bottomGap))
        return (e + inset).rounded(.up)
    }

    /// A margem do lado de fora de uma asa, para o tamanho dela: a da forma estreita em repouso, com um notch baixo (30
    /// pt), o pior caso. A view mede a forma de verdade, que nunca pede mais; a pílula sem notch pede menos.
    public static let wingSide: CGFloat = {
        let notch: CGFloat = 30
        let s = IslandShape(width: 300, height: notch, shoulder: shoulderNarrow, corner: cornerNarrow, topCorner: 0)
        let mid = spill + notch / 2
        return (edge(s, width: s.width, height: notch + spill, y: mid + glyph / 2) + inset).rounded(.up)
    }()

    /// A largura de uma asa com `content` de largura: a margem de fora, o conteúdo e o espaço até a câmera.
    public static func wing(_ content: CGFloat) -> CGFloat { wingSide + content + cameraGap }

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
            return IslandShape(width: width, height: height, shoulder: wide ? shoulderWide : shoulderNarrow,
                               corner: wide ? cornerWide : cornerNarrow, topCorner: 0,
                               offsetX: offset, drop: 0, shadow: shadow, wide: wide, visible: visible)
        }
        let radius = wide ? cornerWide : height / 2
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
