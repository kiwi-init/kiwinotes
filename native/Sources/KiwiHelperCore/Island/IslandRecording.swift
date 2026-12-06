import CoreGraphics
import Foundation

/// A gravação na ilha (spec #1957, T2439): a reunião ou o áudio do Mac, pelos eventos do helper (`meeting.started`,
/// `meeting.minePaused`, `meeting.stopped`), quem quer que tenha começado (a ilha, o atalho, o pop-up, o app).
///
/// O ponto vermelho e o tempo ficam nas asas. No hover, a ilha mostra **Pausar** (o mic da pessoa, como o painel da
/// reunião de hoje) e **Parar**, em vez dos atalhos, para não esconder o parar. Com o mic pausado, o ponto fica laranja; o
/// tempo segue, porque o áudio do Mac continua gravando. Ao parar, "Salva" fica 1,2 s na asa, e a ilha volta ao ponto.
public struct IslandRecording: Equatable {
    public enum Kind: String, Equatable {
        /// A reunião: o mic da pessoa e o áudio do Mac.
        case meeting
        /// Só o áudio do Mac: o mic nunca abre (`meeting.start {mine: false}`).
        case macAudio
    }

    public enum Phase: Equatable {
        case recording(since: TimeInterval)
        case saved(until: TimeInterval)
    }

    public static let savedFor: TimeInterval = 1.2
    /// As asas: o ponto à esquerda da câmera, o tempo à direita.
    public static let wing: CGFloat = IslandLayout.wing(40)
    /// O hover: a altura abaixo da câmera e a largura mínima.
    public static let hover = CGSize(width: 340, height: 64)

    public private(set) var kind: Kind
    public private(set) var phase: Phase
    public private(set) var minePaused: Bool

    public init(kind: Kind, since: TimeInterval, minePaused: Bool = false) {
        self.kind = kind
        phase = .recording(since: since)
        self.minePaused = minePaused || kind == .macAudio
    }

    public var isRecording: Bool {
        if case .recording = phase { return true }
        return false
    }

    /// O tempo gravado, em segundos inteiros.
    public func elapsed(now: TimeInterval) -> Int {
        guard case let .recording(since) = phase else { return 0 }
        return max(0, Int(now - since))
    }

    /// "12:05", ou "1:02:03" depois de uma hora.
    public static func clock(_ seconds: Int) -> String {
        let h = seconds / 3600, m = seconds / 60 % 60, s = seconds % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    /// O mic da pessoa pausou ou voltou. No áudio do Mac, ele nunca abre.
    public mutating func setMinePaused(_ paused: Bool) {
        minePaused = paused || kind == .macAudio
    }

    /// A gravação parou: o "Salva" na asa.
    public mutating func stop(now: TimeInterval) {
        phase = .saved(until: now + Self.savedFor)
    }

    /// O "Salva" já saiu?
    public func gone(now: TimeInterval) -> Bool {
        if case let .saved(until) = phase { return now >= until }
        return false
    }

    /// O pausar faz sentido? No áudio do Mac não há mic para pausar.
    public var canPauseMine: Bool { kind == .meeting && isRecording }

    /// O que a gravação pede da forma.
    public var size: IslandActivitySize {
        IslandActivitySize(left: Self.wing, right: Self.wing, hover: isRecording ? Self.hover : nil)
    }
}
