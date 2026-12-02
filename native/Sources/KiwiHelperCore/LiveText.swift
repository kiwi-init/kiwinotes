import Foundation

/// L22 (issue #4): the text in the pill while the person speaks. Pure, so `swift test` covers it.
///
/// It doesn't use FluidAudio's `SlidingWindowAsrManager`: its first window only goes out with chunk + right context
/// (11 + 2 s) of audio, and most dictations end before that. Instead, the dictation's own Parakeet (already loaded, no
/// new model, no extra RAM) decodes again the last `window` seconds every `interval`, one decode at a time. The pill
/// only has room for the end of the sentence, so the tail is all it needs. The final text is still the whole
/// recording's, decoded once at the end, as before: the live text is only for the eyes.
public struct LiveText: Sendable {
    /// Seconds between two decodes.
    public static let interval: TimeInterval = 0.5
    /// Seconds of audio decoded each time (the end of the recording).
    public static let window: TimeInterval = 8
    /// Nothing before this much audio: the model invents words on half a syllable.
    public static let firstAfter: TimeInterval = 0.6
    /// How much new audio there must be since the last decode.
    public static let minNew: TimeInterval = 0.3
    /// The text kept for the pill (the view cuts the head with "…"): a few lines' worth, never the whole dictation.
    public static let maxLength = 160

    public let sampleRate: Double
    /// Samples recorded when the last decode began; nil before the first.
    public private(set) var decodedAt: Int?
    /// When the last decode began (uptime seconds).
    public private(set) var lastAt: TimeInterval?
    /// What the pill shows now.
    public private(set) var text = ""

    public init(sampleRate: Double = 16_000) {
        self.sampleRate = sampleRate
    }

    /// The part of the recording to decode now, or nil (too soon, too little audio, or a decode still running).
    /// `total`: samples recorded so far.
    public mutating func next(total: Int, now: TimeInterval, busy: Bool) -> Range<Int>? {
        guard !busy, total >= Int(Self.firstAfter * sampleRate) else { return nil }
        if let lastAt, now - lastAt < Self.interval { return nil }
        if let decodedAt, total - decodedAt < Int(Self.minNew * sampleRate) { return nil }
        decodedAt = total
        lastAt = now
        return max(0, total - Int(Self.window * sampleRate))..<total
    }

    /// The decoded text of a window. Returns the text to show, or nil when nothing changed.
    /// `cut`: the window starts after the recording's start, so its first word may be half a word: it goes.
    public mutating func decoded(_ raw: String, cut: Bool) -> String? {
        let shown = Self.clean(raw, cut: cut)
        // A window with nothing in it (a pause) keeps what's there: the words don't blink away mid-sentence.
        guard !shown.isEmpty, shown != text else { return nil }
        text = shown
        return shown
    }

    static func clean(_ raw: String, cut: Bool) -> String {
        var words = raw.split(whereSeparator: \.isWhitespace).map(String.init)
        if cut, words.count > 1 { words.removeFirst() }
        var out = words.joined(separator: " ")
        if out.count > maxLength {
            // Keep the end, from a word's start.
            let tail = String(out.suffix(maxLength))
            out = tail.firstIndex(of: " ").map { String(tail[tail.index(after: $0)...]) } ?? tail
        }
        return out
    }
}
