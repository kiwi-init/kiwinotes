import Foundation

/// Spec #71 B (T601): the card the Service "Adicionar ao dicionário do Kiwi" opens. Unlike the dictation's offer
/// (`LearnPrompt`), the right word is not known: the card has a field, filled with the spell checker's first suggestion
/// (or the word itself) and selected, and the person confirms with ↩ or leaves with Esc (lead #652). Only the state
/// lives here; the card is `LearnPanel` in the executable.
public struct LearnAsk: Equatable {
    /// The selected word.
    public let word: String
    /// What the field starts with.
    public let prefill: String

    public init(word: String, prefill: String) {
        self.word = word
        self.prefill = prefill
    }
}

public enum LearnAskAnswer: Equatable {
    /// ↩ (or "Adicionar"): the app adds the word and the Service gives `to` back in place of the selection.
    case add(String)
    /// Esc (or "Agora não"): the selection goes back untouched.
    case notNow
    /// Nobody answered in time, a newer request took its place, or a dictation started: untouched too.
    case expired
}

public final class LearnAskPrompt {
    /// How long the card waits: under the Service app's own wait (`ServiceLearn`).
    public static let timeout = ServiceLearn.cardTimeout

    /// The request on the card now, or nil.
    public private(set) var current: LearnAsk?
    /// The card shows `current` (or hides, with nil).
    public var onChange: ((LearnAsk?) -> Void)?
    /// Each request is answered exactly once.
    public var onAnswer: ((LearnAsk, LearnAskAnswer) -> Void)?

    private let schedule: (TimeInterval, @escaping () -> Void) -> Void
    private var generation = 0

    /// `schedule` runs a closure after a delay (the main queue in the helper, a fake clock in the tests).
    public init(schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void) {
        self.schedule = schedule
    }

    /// Puts a request on the card. One still up expires: its Service call gets the selection back untouched.
    public func ask(_ ask: LearnAsk) {
        if let old = current { onAnswer?(old, .expired) }
        current = ask
        generation += 1
        let mine = generation
        onChange?(ask)
        schedule(Self.timeout) { [weak self] in
            guard let self, self.generation == mine else { return }
            self.answer(.expired)
        }
    }

    /// The person answered (or the time ran out). False with no request up, or an `add` whose word is empty or has
    /// several lines: then the card stays as it is.
    @discardableResult
    public func answer(_ answer: LearnAskAnswer) -> Bool {
        guard let ask = current else { return false }
        var final = answer
        if case let .add(text) = answer {
            guard let word = ServiceLearn.answer(text) else { return false }
            final = .add(word)
        }
        current = nil
        generation += 1
        onChange?(nil)
        onAnswer?(ask, final)
        return true
    }

    /// A dictation started: the card gives the place to the pill.
    public func dictationStarted() {
        answer(.expired)
    }
}

/// What the card shows: the Service's request wins over the dictation's offer (the person just asked for it).
public enum LearnCard: Equatable {
    case offer(LearnOffer)
    case ask(LearnAsk)

    public static func showing(offer: LearnOffer?, ask: LearnAsk?) -> LearnCard? {
        if let ask { return .ask(ask) }
        return offer.map(LearnCard.offer)
    }

    /// Only the Service's card takes the keyboard (it has a field). The dictation's card never does: the person is
    /// typing in their own field (lead #652).
    public var takesKeyboard: Bool {
        if case .ask = self { return true }
        return false
    }
}
