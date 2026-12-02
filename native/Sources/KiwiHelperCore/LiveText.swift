import Foundation

/// L22 (issue #4): the text in the pill while the person speaks. Pure, so `swift test` covers it.
///
/// It doesn't use FluidAudio's `SlidingWindowAsrManager`: its first window only goes out with chunk + right context
/// (11 + 2 s) of audio, and most dictations end before that. Instead, the dictation's own Parakeet (already loaded, no
/// new model, no extra RAM) decodes again the last `window` seconds every `interval`, one decode at a time. The pill
/// only has room for the end of the sentence, so the tail is all it needs. The final text is still the whole
/// recording's, decoded once at the end, as before: the live text is only for the eyes.
///
/// **The cost is per decode, not per second of audio:** FluidAudio pads every input to the model's 15 s, so a 2 s window
/// costs about as much as an 8 s one. So it decodes as seldom as it can: every `interval`, and never when the new audio is
/// silence (a pause leaves the words on screen as they are).
public struct LiveText: Sendable {
    /// Seconds between two decodes. Each costs ~0.15 s of CPU on an M1 (T36880, review #37166).
    public static let defaultInterval: TimeInterval = 1
    /// Seconds of audio decoded each time (the end of the recording).
    public static let defaultWindow: TimeInterval = 8
    /// Nothing before this much audio: the model invents words on half a syllable.
    public static let firstAfter: TimeInterval = 0.6
    /// How much new audio there must be since the last decode.
    public static let minNew: TimeInterval = 0.3
    /// The text kept for the pill (the view cuts the head with "…"): a few lines' worth, never the whole dictation.
    public static let maxLength = 160
    /// A 30 ms frame louder than this (RMS, about −46 dBFS) is sound worth a decode. A quiet room's mic stays well under
    /// it; a quiet voice is well over it. Under it for all the new audio: a pause, no decode.
    public static let soundRMS: Float = 0.005

    public let sampleRate: Double
    public let interval: TimeInterval
    public let window: TimeInterval
    /// Samples recorded when the last decode was decided; nil before the first.
    public private(set) var decodedAt: Int?
    /// When the last decode was decided (uptime seconds).
    public private(set) var lastAt: TimeInterval?
    /// What the pill shows now.
    public private(set) var text = ""

    public init(sampleRate: Double = 16_000, interval: TimeInterval = defaultInterval, window: TimeInterval = defaultWindow) {
        self.sampleRate = sampleRate
        self.interval = max(0.1, interval)
        self.window = max(1, window)
    }

    /// The part of the recording to read now, and which of it is new since the last decode; nil when it's too soon,
    /// there's too little audio, or a decode is still running. `total`: samples recorded so far. Once read, call
    /// `shouldDecode` with the new part.
    public mutating func next(total: Int, now: TimeInterval, busy: Bool) -> (window: Range<Int>, new: Range<Int>)? {
        guard !busy, total >= Int(Self.firstAfter * sampleRate) else { return nil }
        if let lastAt, now - lastAt < interval { return nil }
        let from = decodedAt ?? 0
        if decodedAt != nil, total - from < Int(Self.minNew * sampleRate) { return nil }
        decodedAt = total
        lastAt = now
        return (max(0, total - Int(window * sampleRate))..<total, from..<total)
    }

    /// Whether the new audio has sound in it. A pause doesn't decode: the words on screen stay, and the CPU rests.
    public static func shouldDecode<C: Collection>(new samples: C, sampleRate: Double = 16_000) -> Bool where C.Element == Float {
        let frame = max(1, Int(sampleRate * 0.03))
        var sum: Float = 0
        var n = 0
        for s in samples {
            sum += s * s
            n += 1
            if n == frame {
                if (sum / Float(n)).squareRoot() > soundRMS { return true }
                sum = 0
                n = 0
            }
        }
        return n > 0 && (sum / Float(n)).squareRoot() > soundRMS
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
