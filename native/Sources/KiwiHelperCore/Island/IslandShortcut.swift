import Foundation

/// Os quatro atalhos da ilha aberta (spec #1957, T2439), ligados às ações de hoje do app. O mic só abre no clique da
/// pessoa num deles.
public enum IslandShortcut: String, CaseIterable, Equatable {
    /// O ditado, como o atalho: começa a ouvir, e um toque no atalho (ou o ✓) termina.
    case dictate
    /// A gravação de reunião, como o atalho da reunião (o mic e o áudio do Mac).
    case meeting
    /// Só o áudio do Mac, sem o mic.
    case macAudio
    /// Falar com o Kiwi: hoje, a Início do hub, onde se digita para ele (a parte C traz o campo para a ilha).
    case kiwi

    /// A chave do texto no `Localizable.xcstrings`. O Kiwi não tem: o nome é o mesmo nas duas línguas.
    public var textKey: String? { self == .kiwi ? nil : "island.shortcut.\(rawValue)" }

    /// O nome curto embaixo do botão, na língua do app.
    public var title: String {
        textKey.map { HelperLocale.text($0) } ?? "Kiwi" // i18n-ok: o nome do Kiwi, igual em pt e en
    }

    /// O símbolo do SF Symbols.
    public var symbol: String {
        switch self {
        case .dictate: "mic.fill"
        case .meeting: "person.2.fill"
        case .macAudio: "speaker.wave.2.fill"
        case .kiwi: "bubble.left.fill"
        }
    }

    /// Com uma gravação de reunião em curso, os atalhos de gravar não começam outra.
    public func available(recording: Bool) -> Bool {
        switch self {
        case .meeting, .macAudio: !recording
        case .dictate, .kiwi: true
        }
    }
}
