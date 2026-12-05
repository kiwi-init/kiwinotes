import Foundation

/// A aparência da ilha (harry #2410): toda preta, que some no notch, ou de vidro abaixo da câmera (em cima continua preta,
/// junto da câmera). Sem o vidro (macOS antes do 26, ou o "Reduzir transparência"), o vidro vira a preta.
public enum IslandAppearance: String, CaseIterable, Equatable {
    case black, glass
}

/// Os Ajustes da ilha que o app manda no `config.set {island: {...}}` (spec #1957, T2439). A ilha vem ligada de fábrica
/// (harry #2421); desligada, a pílula do ditado e a janela do Kiwi seguem como hoje.
///
/// Os campos que este helper não conhece ficam para as partes B e C (o ditado e o Kiwi na ilha), que leem o mesmo objeto:
/// um campo novo não é erro aqui.
public struct IslandSettings: Equatable {
    public var on: Bool
    public var appearance: IslandAppearance
    /// Como o Kiwi aparece na ilha (harry #2416, T2441): a resposta cresce dentro dela, ou o gato sai de dentro.
    public var kiwi: IslandKiwiForm

    public static let defaults = IslandSettings(on: true, appearance: .black, kiwi: .grow)

    public init(on: Bool, appearance: IslandAppearance, kiwi: IslandKiwiForm = .grow) {
        self.on = on
        self.appearance = appearance
        self.kiwi = kiwi
    }

    /// O `island` do `config.set`, sobre os ajustes de agora. Nil se algum campo conhecido vier com um valor que não vale:
    /// aí nada muda.
    public func applying(_ value: Any?) -> IslandSettings? {
        guard let fields = value as? [String: Any] else { return nil }
        var next = self
        if let v = fields["on"] {
            guard let on = v as? Bool else { return nil }
            next.on = on
        }
        if let v = fields["appearance"] {
            guard let name = v as? String, let appearance = IslandAppearance(rawValue: name) else { return nil }
            next.appearance = appearance
        }
        if let v = fields["kiwi"] {
            guard let name = v as? String, let kiwi = IslandKiwiForm(rawValue: name) else { return nil }
            next.kiwi = kiwi
        }
        return next
    }
}

/// As regras do sistema que a ilha segue, no momento.
public struct IslandAccessibility: Equatable {
    /// "Reduzir movimento": nenhuma mola e nenhum crescer; cada forma aparece por cima da anterior, num esmaecer.
    public var reduceMotion: Bool
    /// O vidro está disponível (`KiwiGlass.on`: macOS 26 e o "Reduzir transparência" desligado).
    public var glass: Bool

    public init(reduceMotion: Bool, glass: Bool) {
        self.reduceMotion = reduceMotion
        self.glass = glass
    }

    /// A aparência que a ilha usa de fato: o vidro sem o vidro do sistema vira a preta.
    public func appearance(_ chosen: IslandAppearance) -> IslandAppearance {
        chosen == .glass && !glass ? .black : chosen
    }
}
