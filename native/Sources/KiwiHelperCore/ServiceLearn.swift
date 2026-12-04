import Foundation

/// Spec #71 B (T601): the macOS Service "Adicionar ao dicionário do Kiwi" (right click › Services). A small app in
/// `Contents/Helpers/` serves it: it gets the selection, asks the Kiwi app over `service.sock` (the app shows the card
/// through the helper, with a field holding the right word) and gives back the right word to replace the selection,
/// or the selection untouched. With the Kiwi closed there is no socket: the selection goes back untouched at once.
public enum ServiceLearn {
    /// The app's socket for the Service, next to `sidecar.sock` (that one takes the helper only).
    public static let socketName = "service.sock"
    /// The cap macOS gets in the Info.plist (`NSTimeout`): the app that asked waits this long, at most.
    public static let serviceTimeout: TimeInterval = 30
    /// How long the Service app waits for the Kiwi: under the cap, so the untouched selection still goes back in time.
    public static let answerTimeout: TimeInterval = 28
    /// The card's own cap, in the helper: under the Service app's wait.
    public static let cardTimeout: TimeInterval = 26

    /// The word to ask about: one line, not empty, at most `LearnOffer.maxLength` characters. Nil: the selection goes
    /// back untouched, with no card (lead #652).
    public static func selection(_ text: String?) -> String? {
        guard let text else { return nil }
        guard text.rangeOfCharacter(from: .newlines) == nil else { return nil }
        let word = text.trimmingCharacters(in: .whitespaces)
        guard !word.isEmpty, word.count <= LearnOffer.maxLength else { return nil }
        return word
    }

    /// What the card's field starts with: the spell checker's first suggestion, or the word itself (lead #652).
    public static func prefill(_ word: String, suggestions: [String]) -> String {
        suggestions.first { !$0.isEmpty && $0 != word } ?? word
    }

    /// The right word the person confirmed, ready to go back: trimmed, one line, not empty, within the length.
    public static func answer(_ text: String?) -> String? { selection(text) }

    /// Where the Kiwi app listens: `KIWI_DATA_DIR` (tests and the headless CLI) or Application Support. Nil when the
    /// path is too long for a unix socket (the app then has no Service socket either).
    public static func socketPath(environment: [String: String], home: String) -> String? {
        let dir = environment["KIWI_DATA_DIR"].flatMap { $0.isEmpty ? nil : $0 }
            ?? (home as NSString).appendingPathComponent("Library/Application Support/KiwiNotes")
        let path = (dir as NSString).appendingPathComponent(socketName)
        return path.utf8.count <= 100 ? path : nil
    }

    /// The request line (NDJSON v1, ADR 0001).
    public static func request(word: String, id: String = "1") throws -> Data {
        try IPC.encode("service.learn", id: id, ["word": word])
    }

    /// The right word in the app's answer, or nil (the person kept it as it was, closed the card, or something failed).
    public static func reply(_ message: InboundMessage, id: String = "1") -> String? {
        guard message.type == "result", message.id == id, message.fields["ok"] as? Bool == true,
              let data = message.fields["data"] as? [String: Any] else { return nil }
        return answer(data["to"] as? String)
    }
}

/// The Service app's side of `service.sock`: one question, one answer, then the connection closes.
public enum ServiceLearnClient {
    /// The right word for `word`, or nil: no Kiwi running (no socket), no answer in `timeout`, or the card closed.
    /// Blocks the calling thread (the Service handler waits anyway: macOS holds the asking app until it returns).
    public static func ask(_ word: String, path: String, timeout: TimeInterval = ServiceLearn.answerTimeout) -> String? {
        guard let connection = try? SocketConnection.connect(path: path), let line = try? ServiceLearn.request(word: word) else { return nil }
        let done = DispatchSemaphore(value: 0)
        let lock = NSLock()
        var result: String?
        var answered = false
        func finish(_ value: String?) {
            lock.lock()
            defer { lock.unlock() }
            guard !answered else { return }
            answered = true
            result = value
            done.signal()
        }
        connection.onMessage = { message in if message.type == "result" { finish(ServiceLearn.reply(message)) } }
        connection.onClose = { finish(nil) }
        connection.start()
        connection.send(line)
        if done.wait(timeout: .now() + timeout) == .timedOut { finish(nil) }
        connection.onClose = nil
        connection.close()
        lock.lock()
        defer { lock.unlock() }
        return result
    }
}
