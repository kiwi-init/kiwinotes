import CoreGraphics
import Foundation

// O Kiwi na ilha (spec #1957, fase 2, parte C, T2441). Sala limpa: escrita só a partir da descrição do T1968 (seção 5, o
// teclado só com um campo de texto) e da cena 4 do lab `lab/ilha/` do T1969. Nenhum código de fora.
//
// O app não muda o jeito de mandar o gato: os mesmos `catOverlay.*` de hoje. Com a ilha ligada e à vista, o helper os
// leva para a ilha, numa das duas formas que a pessoa escolhe nos Ajustes (harry #2416).

/// Como o Kiwi aparece na ilha.
public enum IslandKiwiForm: String, CaseIterable, Equatable {
    /// A: a conversa dentro da ilha. O campo, o pensando, o andamento e a resposta crescem para baixo.
    case grow
    /// B: a ilha fica nas asas (o ponto e o andamento), e o gato desce de trás dela, com o balão.
    case cat
}

/// O que a ilha mostra do Kiwi agora. Puro: o helper o monta com os `catOverlay.*` e o campo da ilha.
public struct IslandKiwi: Equatable {
    /// O rosto do pedido, do estado do gato.
    public enum Mood: String, Equatable {
        /// Ouvindo, pensando ou fazendo: o ponto respira e os pontinhos andam.
        case working
        case done
        case error

        /// Do estado do gato (`catOverlay.show`/`state`): `pronto` e `erro` têm rosto próprio; o resto é trabalho.
        public init(estado: String) {
            switch estado {
            case "pronto": self = .done
            case "erro": self = .error
            default: self = .working
            }
        }
    }

    /// Uma nota que a resposta cita (spec #17683): o clique a abre, pelo mesmo `catOverlay.openPath` do balão do gato.
    public struct Link: Equatable {
        public var text: String
        public var path: String
        public init(text: String, path: String) {
            self.text = text
            self.path = path
        }
    }

    /// A pesquisa na web (spec #104): desligada no pedido, o [Ligar a pesquisa na web]; depois de ligar, a frase.
    public enum Web: String, Equatable {
        case off
        case on
    }

    /// O balão do app (`catOverlay.bubble`), com as notas citadas e o botão da web, como no balão do gato.
    public struct Bubble: Equatable {
        public var text: String
        public var error: Bool
        /// A pergunta "Precisa de mais alguma coisa?".
        public var ask: Bool
        /// O andamento ("Lendo 3 notas"), não a resposta.
        public var progress: Bool
        /// O que a pessoa pediu, quando veio junto do andamento.
        public var heard: String?
        /// As notas citadas, na ordem do texto.
        public var links: [Link]
        public var web: Web?

        public init(text: String, error: Bool = false, ask: Bool = false, progress: Bool = false, heard: String? = nil,
                    links: [Link] = [], web: Web? = nil) {
            self.text = text
            self.error = error
            self.ask = ask
            self.progress = progress
            self.heard = heard
            self.links = links
            self.web = web
        }

        /// A linha de baixo da resposta: as notas citadas e a web.
        public var hasActions: Bool { !progress && (!links.isEmpty || web != nil) }
    }

    /// O campo aberto: a pessoa ainda escreve. Só nele a ilha pega o teclado (T1968, seção 5).
    public var field: Bool
    /// O pedido que saiu do campo da ilha (a linha de cima, como o `heard` do balão).
    public var question: String?
    public var mood: Mood
    public var bubble: Bubble?

    public init(field: Bool = false, question: String? = nil, mood: Mood = .working, bubble: Bubble? = nil) {
        self.field = field
        self.question = question
        self.mood = mood
        self.bubble = bubble
    }

    /// A linha de cima: o que a pessoa pediu, pelo campo ou pela fala.
    public var asked: String? { question ?? bubble?.heard }

    /// Há algo para crescer para baixo (a forma A): o campo, o pedido ou o balão.
    public var hasBody: Bool { field || asked != nil || bubble != nil }
}

/// Como a conversa do Kiwi fecha na ilha, sem o ✕ (spec #4418, parte 4, harry #4943): o Esc, o clique fora e o mouse
/// saindo. Fechar é o mesmo `catOverlay.close` do ✕: o app tira o Kiwi e, com o pedido em andamento, o cancela.
public enum IslandKiwiClose {
    /// O Esc fecha com a conversa na ilha (a forma A) e o ponteiro nela, como o Esc do balão do gato com o mouse em cima
    /// (spec #32534): fora disso, o Esc é dos outros apps. Vale também no meio do pedido, para cancelar como o ✕ fazia.
    /// Com o campo aberto, não: lá o Esc é do campo, que tem o teclado.
    public static func escape(_ k: IslandKiwi, form: IslandKiwiForm, shown: Bool, pointerInside: Bool) -> Bool {
        shown && form == .grow && !k.field && k.hasBody && pointerInside
    }

    /// O clique fora e o mouse saindo fecham só a resposta (não o andamento): passar pela ilha no meio do pedido, ou
    /// clicar em outro app enquanto o Kiwi pensa, não cancela nada.
    public static func answer(_ k: IslandKiwi, form: IslandKiwiForm, shown: Bool) -> Bool {
        shown && form == .grow && !k.field && k.bubble.map { !$0.progress } == true
    }
}

/// As medidas do Kiwi na ilha.
public enum IslandKiwiLayout {
    /// As asas, dos lados da câmera: o ponto do Kiwi (8 pt) à esquerda, o andamento (os pontinhos, 18 pt) à direita, com a
    /// margem interna (spec #4418).
    public static let wings = IslandActivitySize(left: IslandLayout.wing(8), right: IslandLayout.wing(18))
    /// A largura da conversa (a da ilha aberta, para o campo não pular quando ela fecha).
    public static let width: CGFloat = IslandLayout.open.width
    /// A margem de baixo da conversa e o espaço entre as linhas.
    public static let bottom: CGFloat = IslandLayout.inset
    public static let spacing: CGFloat = 10
    /// O campo de texto.
    public static let field: CGFloat = 40
    /// Uma linha de texto (a do pedido e a do andamento).
    public static let line: CGFloat = 18
    /// A linha das notas citadas e da web, embaixo da resposta.
    public static let actions: CGFloat = 24
    /// A resposta cresce até aqui, e o resto rola dentro dela.
    public static let answerMax: CGFloat = 168
    /// A margem dos lados da conversa (spec #4418, harry #4409): a margem interna a partir da borda de verdade, depois do
    /// ombro e no canto de baixo. Antes eram 22 pt do retângulo, e com notch o texto ficava a 3 pt da borda.
    public static func padding(notch: Bool) -> CGFloat { IslandLayout.wideSide(notch: notch, bottomGap: bottom) }
    /// A largura do texto da resposta (para medir a altura).
    public static func textWidth(notch: Bool) -> CGFloat { width - 2 * padding(notch: notch) }

    /// A altura abaixo da câmera (a forma A). `answer`: a altura medida do texto do balão, sem o teto.
    public static func below(_ k: IslandKiwi, answer: CGFloat) -> CGFloat {
        guard k.hasBody else { return 0 }
        var rows: [CGFloat] = []
        if k.field { rows.append(field) } else if k.asked != nil { rows.append(line) }
        if let b = k.bubble {
            rows.append(min(max(answer, line), answerMax))
            if b.hasActions { rows.append(actions) }
        } else if !k.field {
            rows.append(line) // o "Pensando…"
        }
        return (rows.reduce(0, +) + CGFloat(rows.count - 1) * spacing + 8 + bottom).rounded(.up)
    }

    /// O tamanho que o Kiwi pede da forma. O campo cresce nas duas formas; depois de enviar, a forma B e um pedido sem
    /// nada para mostrar (uma rotina) ficam só nas asas.
    public static func size(_ k: IslandKiwi, form: IslandKiwiForm, answer: CGFloat) -> IslandActivitySize {
        guard form == .grow || k.field, k.hasBody else { return wings }
        let b = below(k, answer: answer)
        // O hover não troca a conversa pelos atalhos: a mesma conta, e a forma só ganha o pulso.
        return IslandActivitySize(left: wings.left, right: wings.right, below: b, belowWidth: width,
                                  hover: CGSize(width: width, height: b))
    }

    /// Quem mostra o Kiwi agora: a ilha (numa das formas) ou a janela do gato de hoje. A ilha só pega quando está à vista
    /// nesta mesa (na tela cheia ela some, e o gato volta para a janela dele).
    public static func route(settings: IslandSettings, running: Bool, onActiveSpace: Bool) -> IslandKiwiForm? {
        guard settings.on, running, onActiveSpace else { return nil }
        return settings.kiwi
    }
}

/// O texto da resposta na ilha: o markdown do agente sem os títulos, as listas e as citações (fica o negrito, o itálico e o
/// código, que o `AttributedString` desenha). Os links viram o texto deles: o balão do gato é quem os abre.
public enum IslandKiwiText {
    public static func plain(_ markdown: String) -> String {
        var out: [String] = []
        var fence = false
        for raw in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") || line.hasPrefix("~~~") { fence.toggle(); continue }
            if fence { out.append(String(raw)); continue }
            var l = line
            while l.hasPrefix(">") { l = String(l.dropFirst()).trimmingCharacters(in: .whitespaces) }
            if let r = l.range(of: "^#{1,6}\\s+", options: .regularExpression) { l = String(l[r.upperBound...]) }
            if let r = l.range(of: "^[-*+]\\s+", options: .regularExpression) { l = "• " + l[r.upperBound...] }
            l = l.replacingOccurrences(of: "!?\\[([^\\]]*)\\]\\([^)]*\\)", with: "$1", options: .regularExpression)
            out.append(l)
        }
        // Mais de uma linha em branco seguida vira uma.
        return out.joined(separator: "\n").replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public extension CatPlacement {
    /// A forma B: o gato pequeno, encostado no lado esquerdo da janela, com o balão embaixo e à direita dele.
    static let island = CatPlacement(position: .topLeft, scale: Double(minScale))

    /// Quanto o corpo do gato fica abaixo da ilha (as orelhas cabem nesse espaço).
    static let islandGap: CGFloat = 12

    /**
     A janela do gato embaixo da ilha (a forma B): o corpo centrado na ilha, `islandGap` abaixo dela, e o espaço do balão
     aberto embaixo e à direita, como nos cantos de cima. A parte de cima da janela (a folga sobre as orelhas) fica atrás
     da ilha, que está num nível acima. `anchor`: a forma da ilha na tela; `visible`: a área útil, para o balão.
     */
    func islandWindowFrame(visible: CGRect, anchor: CGRect) -> CGRect {
        let L = CatOverlayLayout.self
        let c = catSize
        let catX = (anchor.midX - c.width * (L.bodyX0 + L.bodyX1) / 2).rounded()
        let catTop = (anchor.minY - Self.islandGap + c.height * L.bodyY0).rounded()
        let cat = CGRect(x: catX, y: catTop - c.height, width: c.width, height: c.height)
        let room = cat.minY - visible.minY
        let h = max(L.bubbleHeight, min(Self.openBubbleMaxHeight, room.rounded(.down)))
        let side = visible.maxX - (catX + size.width)
        let extra = max(0, min(Self.openBubbleWidth - L.bubbleWidth, side.rounded(.down)))
        return CGRect(x: catX, y: cat.minY - h, width: size.width + extra, height: c.height + h)
    }

    /// De onde o gato sai (e para onde volta): a mesma janela, subida até o corpo ficar todo atrás da ilha.
    func islandHiddenFrame(_ frame: CGRect) -> CGRect {
        let L = CatOverlayLayout.self
        let dy = (catSize.height * (L.bodyY1 - L.bodyY0) + Self.islandGap).rounded(.up)
        return frame.offsetBy(dx: 0, dy: dy)
    }
}
